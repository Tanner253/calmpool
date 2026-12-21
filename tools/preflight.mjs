// Launch checks: everything that can be checked from this PC, before and after the launch.
//   node tools/preflight.mjs mainnet            before launch (launch/RUNBOOK.md step 0)
//   node tools/preflight.mjs mainnet --live     after launch: the site, the pool, the tree, the loop (step 13)
//   node tools/preflight.mjs devnet [--live]    the same against devnet (the rehearsal)
//   --no-tests skips the test suite (about a minute); --no-lean skips building the served proofs
// Each line: ok, todo (a later runbook step does it) or FAIL. Exit 1 on any FAIL. Never prints a secret:
// keys and tokens are checked for presence and by use, URLs by host only.
import { readFileSync, existsSync, statSync, readdirSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const net = process.argv[2];
if (net !== 'mainnet' && net !== 'devnet') { console.error('usage: node tools/preflight.mjs <mainnet|devnet> [--live] [--no-tests]'); process.exit(2); }
const live = process.argv.includes('--live');
process.env.EIDOS_CLUSTER = net;
const GENESIS = { mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' };
let fails = 0, todos = 0;
const line = (kind, what, note = '') => { if (kind === 'FAIL') fails++; if (kind === 'todo') todos++; console.log(`${kind.padEnd(4)}  ${what}${note ? ` (${note})` : ''}`); };
const check = (cond, what, bad = '') => line(cond ? 'ok' : 'FAIL', what, cond ? '' : bad);
const step = (n) => `RUNBOOK step ${n}`;
const host = (u) => { try { return new URL(u).host; } catch { return '?'; } };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const dotenv = existsSync(join(ROOT, '.env')) ? parseEnv(readFileSync(join(ROOT, '.env'), 'utf8')) : {};
const getJson = async (url, ms = 15_000) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); return { status: r.status, body: r.ok ? await r.json().catch(() => null) : null }; };
const rpcCall = async (url, method, params = []) => (await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) })).json()).result;

console.log(`calm preflight: ${net}${live ? ', live' : ', before launch'}\n`);

// ── the program build and its first fee rule ──
const soPath = join(ROOT, 'launch', 'calm_program.so');
const recorded = read('web/data/program.json').executableHash;
if (existsSync(soPath)) {
  const so = readFileSync(soPath);
  let end = so.length;
  while (end > 0 && so[end - 1] === 0) end--;
  check(sha(so.subarray(0, end)) === recorded, `launch/calm_program.so is the recorded build ${recorded.slice(0, 12)}…`, 'the launch console will refuse it');
} else line('FAIL', 'launch/calm_program.so exists', 'build it in WSL: bash tools/build-program.sh launch');
const { seedOf } = await import('../client/v1.mjs');
const SEED = seedOf(net), seedFile = join(ROOT, 'proofs', ...SEED.cert.split('/'));
check(existsSync(seedFile) && readFileSync(seedFile, 'utf8').includes(SEED.hex), `proofs/${SEED.cert} certifies ${net}'s version 1 fee rule`);

// ── the site build on this PC (web/, what the next deploy ships) ──
// Once a network's record exists, the build must have run for it: the record's pool baked into the bundles,
// and web/source holding that network's certificates, version 1 the seed (tools/calm-web-build.mjs).
{
  const recFile = join(ROOT, 'web', 'data', net === 'mainnet' ? 'deployment.mainnet.json' : 'deployment.json');
  if (!existsSync(recFile)) line('todo', `the site build for ${net}`, `${step(8)} writes the record and builds`);
  else {
    const rec = JSON.parse(readFileSync(recFile, 'utf8'));
    const chunks = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => join(d, f)) : []);
    const baked = [...chunks(join(ROOT, 'web', 'assets')), ...chunks(join(ROOT, 'web', 'assets', 'chunks'))].some((f) => readFileSync(f, 'utf8').includes(rec.pool));
    const src = join(ROOT, 'web', 'source');
    const v1 = join(src, 'v1.lean');
    const seedOk = existsSync(v1) && existsSync(seedFile) && sha(readFileSync(v1)) === sha(readFileSync(seedFile));
    const certDir = join(ROOT, 'proofs', 'Certs', ...(net === 'mainnet' ? ['Mainnet'] : []));
    const want = new Set(['v1.lean', ...(existsSync(certDir) ? readdirSync(certDir) : []).filter((f) => /^Gen\d{4}\.lean$/.test(f)).map((f) => `v${Number(f.slice(3, 7)) + 1}.lean`)]);
    const have = existsSync(src) ? readdirSync(src).filter((f) => /^v\d+\.lean$/.test(f)) : [];
    const setOk = have.length === want.size && have.every((f) => want.has(f));
    check(baked && seedOk && setOk, `the site build on this PC is for the ${net} record (pool ${rec.pool.slice(0, 8)}…)`,
      !baked ? `the bundles do not carry this pool: run node tools/calm-record.mjs ${net}` : !seedOk ? 'web/source/v1.lean is missing or is not the seed certificate' : `web/source has ${have.sort().join(', ') || 'no certificates'}, expected ${[...want].sort().join(', ')}`);
  }
}

// ── the site ──
const origin = process.env.CALM_SITE_ORIGIN || 'https://calmpool.fun';
const www = /^https:\/\/(?!www\.)[a-z0-9-]+\.[a-z]+$/.test(origin) ? origin.replace('://', '://www.') : origin; // calmpool.fun answers on www; a local or preview origin as given
try {
  const p = await getJson(`${www}/data/program.json`);
  check(p.body?.executableHash === recorded, `${host(www)}/proof publishes the same build hash`, p.body ? `it shows ${p.body.executableHash?.slice(0, 12)}…` : `HTTP ${p.status}`);
  const c = await getJson(`${www}/api/config`);
  check(c.status === 200 && c.body, `${host(www)}/api/config answers`, `HTTP ${c.status}`);
  if (c.body) {
    if (live) {
      check(c.body.demo === false, 'the site is live (CALM_DEMO=false)', 'it still shows demo data');
      check(c.body.cluster === net, `the site reads ${net} (CALM_CLUSTER)`, `it reads ${c.body.cluster}`);
    } else line('ok', `the site answers in ${c.body.demo ? 'demo' : 'live'} mode on ${c.body.cluster}${net === 'mainnet' ? '; mainnet and live come at ' + step('10 and 11') : ''}`);
  }
  // a version shipped after the last deploy: /source/v<N>.lean must reach the tree store (web/vercel.json rewrite)
  const rw = await fetch(`${www}/source/v99999.lean`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.text()).catch(() => '');
  check(rw.includes('no such certificate'), 'new versions\' certificates are served from the tree store', 'web/vercel.json lacks the /source/v<N>.lean rewrite; /proof would show ✗ after each new version until a redeploy');
  const t = await getJson(`${www}/api/gt/tree`);
  check(t.status === 200 && t.body?.source === 'blob', `${host(www)}/api/gt/tree reads the Blob store`, t.body ? `source ${t.body.source}` : `HTTP ${t.status}`);
  if (live && t.body) check(t.body.cluster === net && t.body.cycles.length > 0, `the tree has ${net} cycles`, `${t.body.cycles?.length ?? 0} cycles for ${t.body.cluster}`);
  if (live) {
    const ch = await getJson(`${www}/api/gt/chart`, 60_000);
    check(ch.status === 200 && ch.body?.cluster === net && ch.body.pool?.length > 0, `the chart reads the ${net} pool`, ch.body ? `${ch.body.pool?.length ?? 0} price points on ${ch.body.cluster}` : `HTTP ${ch.status}`);
    const h = await getJson(`${www}/api/gt/holders`, 60_000);
    check(h.status === 200 && Number.isFinite(h.body?.holders), `holders count answers (${h.body?.holders ?? '?'})`, `HTTP ${h.status}`);
  }
} catch (e) { line('FAIL', `the site at ${host(www)} answers`, e.message); }

// ── Vercel settings (names only) ──
const ls = spawnSync(process.platform === 'win32' ? 'vercel.cmd' : 'vercel', ['env', 'ls', 'production'], { cwd: join(ROOT, 'web'), encoding: 'utf8', shell: process.platform === 'win32', timeout: 60_000 });
if (ls.status === 0) {
  const names = new Set((ls.stdout || '').split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((n) => /^[A-Z][A-Z0-9_]+$/.test(n)));
  for (const n of ['CALM_SITE_ORIGIN', 'CALM_CLUSTER', 'CALM_DEMO', 'CALM_RPC_URL', 'BLOB_READ_WRITE_TOKEN']) check(names.has(n), `Vercel production has ${n}`, 'missing');
  if (!names.has('CALM_X_URL')) line('todo', 'Vercel production has CALM_X_URL (the X link; can follow the launch)', step(10));
  if (net === 'mainnet' && names.has('FAUCET_KEY')) line(live ? 'FAIL' : 'todo', 'FAUCET_KEY removed from production (devnet only)', step(10));
} else line('FAIL', 'Vercel CLI can list the project settings', 'run it in calm/web: vercel env ls production');

// ── keys and secrets on this PC (presence and use only) ──
const keyFile = (p, what, missing) => (existsSync(join(ROOT, p)) && statSync(join(ROOT, p)).size > 0 ? line('ok', `${what}: ${p} exists`) : missing());
if (net === 'mainnet') {
  keyFile('keys/program.json', 'the calm vanity program key', () => line('FAIL', 'keys/program.json exists', 'the console deploys to the CaLM… address with it'));
  if (existsSync(join(ROOT, 'keys', 'program.json'))) {
    const { Keypair } = await import('@solana/web3.js');
    const pk = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, 'keys', 'program.json'), 'utf8')))).publicKey.toBase58();
    check(pk === read('web/data/deployment.json').programId, `the vanity key is the program address the site names (${pk.slice(0, 8)}…)`);
  }
  keyFile('keys/authority.mainnet.json', "the loop's key", () => line('todo', "the loop's key keys/authority.mainnet.json", `the console makes it, ${step(3)}`));
}
const rpcFile = join(ROOT, 'keys', `rpc.${net}.txt`);
const rpcs = existsSync(rpcFile) ? readFileSync(rpcFile, 'utf8').split('\n').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s)) : [];
if (net === 'mainnet' && !rpcs.length) line('FAIL', 'keys/rpc.mainnet.txt holds a paid mainnet RPC URL', `${step(1)}: the public endpoint rate-limits the loop`);
for (const [i, u] of (rpcs.length ? rpcs : net === 'devnet' ? ['https://api.devnet.solana.com'] : []).entries()) {
  try { const g = await rpcCall(u, 'getGenesisHash'); check(g === GENESIS[net], `RPC ${i + 1} (${host(u)}) answers on ${net}`, `genesis ${String(g).slice(0, 8)}…`); }
  catch (e) { line('FAIL', `RPC ${i + 1} (${host(u)}) answers`, e.message); }
}
const wots = process.env.CALM_WOTS_KEY || join(homedir(), '.calm-cold', `wots.${net}.json`);
if (existsSync(wots)) line('ok', `one-time key chain exists (${wots.replace(homedir(), '~')})`);
else line(live ? 'FAIL' : 'todo', 'one-time key chain (wots-key --keygen, then --init)', step('4 and 9'));

// Claude key: a models lookup costs nothing
if (dotenv.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY) {
  try {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const m = await new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || dotenv.ANTHROPIC_API_KEY }).models.retrieve('claude-sonnet-5-5');
    check(m?.id === 'claude-sonnet-5-5', 'the Claude key works (claude-sonnet-5-5 is available)');
  } catch (e) { line('FAIL', 'the Claude key works', String(e.status || e.message).slice(0, 80)); }
} else line('FAIL', 'ANTHROPIC_API_KEY in calm/.env', 'the search then runs without Claude');

// Blob: write a small probe and read it back
const blobToken = process.env.BLOB_READ_WRITE_TOKEN || dotenv.BLOB_READ_WRITE_TOKEN;
if (blobToken) {
  try {
    const { treeStore } = await import('../web-src/tree-store.mjs');
    const s = treeStore({ BLOB_READ_WRITE_TOKEN: blobToken });
    const at = new Date().toISOString();
    await s.put('preflight/probe.json', { at });
    check((await s.get('preflight/probe.json', { fresh: true }))?.at === at, 'the Blob token in calm/.env writes and reads the tree store');
  } catch (e) { line('FAIL', 'the Blob token works', e.message.split('\n')[0]); }
} else line('FAIL', 'BLOB_READ_WRITE_TOKEN in calm/.env', 'the loop then keeps the tree on this PC only');

// ── the loop's tools on this PC ──
check(Number(process.versions.node.split('.')[0]) >= 20, `Node ${process.versions.node} (20 or later)`);
const exe = (p) => existsSync(join(ROOT, p));
check(process.platform !== 'win32' || exe('target/x86_64-pc-windows-gnu/release/calm-sim.exe'), 'the simulator is built', 'node tools/cargo-host.mjs build --release -p calm-sim -p calm-difftest');
check(process.platform !== 'win32' || exe('target/x86_64-pc-windows-gnu/release/calm-difftest.exe'), 'the difftest harness is built', 'node tools/cargo-host.mjs build --release -p calm-sim -p calm-difftest');
const LAKE = join(homedir(), '.elan', 'bin', process.platform === 'win32' ? 'lake.exe' : 'lake');
check(existsSync(LAKE), 'Lean (lake) is installed for the certificates');
// "verify it yourself": what /source/lean serves must build on its own, as a visitor would download it
if (process.argv.includes('--no-lean')) line('todo', 'the served proofs build (skipped: --no-lean)');
else if (!existsSync(LAKE)) line('warn', 'the served proofs build (not checked: lake is not installed)');
else if (!existsSync(join(ROOT, 'web', 'source', 'lean', 'lakefile.toml'))) line('FAIL', 'the served proofs build', 'web/source/lean has no lakefile: node tools/calm-web-build.mjs');
else {
  const dir = mkdtempSync(join(tmpdir(), 'calm-lean-'));
  try {
    cpSync(join(ROOT, 'web', 'source', 'lean'), dir, { recursive: true, filter: (f) => !f.endsWith('index.html') });
    const served = readdirSync(dir, { recursive: true }).map(String);
    const r = spawnSync(LAKE, ['build'], { cwd: dir, encoding: 'utf8', timeout: 30 * 60_000 });
    const certCount = served.filter((f) => /Gen\d{4}\.lean$/.test(f)).length;
    check(r.status === 0 && !served.some((f) => /Main\.lean$/.test(f)), `the served proofs build with lake build (the model and ${certCount} certificate(s), no Main.lean)`,
      r.status === 0 ? 'Main.lean is served' : (r.stdout + r.stderr).trim().split('\n').filter((l) => /error/i.test(l)).slice(0, 2).join(' | ') || `lake exited ${r.status ?? r.signal}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ── after launch: the pool, the loop ──
const recFile = join(ROOT, 'data', `deployment.${net}.json`);
if (existsSync(recFile)) {
  const rec = JSON.parse(readFileSync(recFile, 'utf8'));
  const site = net === 'mainnet' ? 'web/data/deployment.mainnet.json' : 'web/data/deployment.json';
  check(existsSync(join(ROOT, site)) && read(site).pool === rec.pool, `the site's record (${site}) names the loop's pool ${rec.pool.slice(0, 8)}…`, `run node tools/calm-record.mjs ${net}`);
  const url = rpcs[0] || 'https://api.devnet.solana.com';
  try {
    const pool = await rpcCall(url, 'getAccountInfo', [rec.pool, { encoding: 'base64' }]);
    check(pool?.value?.owner === rec.programId, `the pool ${rec.pool.slice(0, 8)}… is on chain, owned by the program`);
    const { loopKeyPath } = await import('../loop/lib/keys.mjs');
    const { Keypair } = await import('@solana/web3.js');
    if (existsSync(loopKeyPath(net))) {
      const pk = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(loopKeyPath(net), 'utf8')))).publicKey.toBase58();
      check(pk === rec.authority, "the loop's key is the pool's fee-rule authority");
      const bal = (await rpcCall(url, 'getBalance', [pk]))?.value ?? 0;
      check(bal >= 0.02e9, `the loop's key holds ${(bal / 1e9).toFixed(4)} SOL for its fees`, 'fund it with the console (at least 0.05 SOL)');
    }
    const pq = await (await import('../loop/lib/wots-chain.mjs')).readPq((await import('../loop/lib/chain.mjs')).connection(), new (await import('@solana/web3.js')).PublicKey(rec.pool), new (await import('@solana/web3.js')).PublicKey(rec.programId));
    if (pq) line('ok', `the pool's one-time key account is set (key ${pq.uses} in use)`);
    else line(live ? 'FAIL' : 'todo', "the pool's one-time key account (wots-key --init)", step(9));
  } catch (e) { line('FAIL', 'the pool reads on chain', e.message.split('\n')[0]); }
} else line(live ? 'FAIL' : 'todo', `the deployment record data/deployment.${net}.json`, `the console saves it, ${step(7)}`);
const task = process.platform === 'win32' ? spawnSync('schtasks', ['/query', '/tn', 'calm loop'], { encoding: 'utf8' }) : { status: 1 };
if (task.status === 0) line('ok', 'the "calm loop" task is registered');
else line(live ? 'FAIL' : 'todo', 'the "calm loop" task (tools/schedule.ps1)', step(12));
// the loop service runs on the network data/site-cluster.txt names (devnet when it is missing)
{
  const f = join(ROOT, 'data', 'site-cluster.txt');
  const sc = existsSync(f) ? readFileSync(f, 'utf8').trim() : 'devnet';
  if (sc === net) line('ok', `the loop service runs on ${net} (data/site-cluster.txt)`);
  else line(live ? 'FAIL' : 'todo', `the loop service runs on ${net} (data/site-cluster.txt says ${sc})`, `node tools/calm-record.mjs ${net} writes it, ${step(8)}`);
}
if (live) {
  const log = join(ROOT, 'data', `loop.${net}.log`);
  const last = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').at(-1) : '';
  const age = last ? (Date.now() - Date.parse(last.slice(0, 24))) / 60_000 : Infinity;
  check(age < 45, `the loop logged within the last 45 minutes`, Number.isFinite(age) ? `last line ${Math.round(age)} min ago` : 'no log yet');
}

// ── the tests ──
if (!process.argv.includes('--no-tests')) {
  const t = spawnSync(process.execPath, [join(ROOT, 'tools', 'test.mjs')], { cwd: ROOT, encoding: 'utf8', timeout: 900_000 });
  const failed = (t.stdout || '').split('\n').find((l) => l.startsWith('failed:'));
  check(t.status === 0, 'the test suite passes', failed || `exit ${t.status}`);
}

console.log(`\n${fails ? `${fails} FAIL` : 'no failures'}${todos ? `, ${todos} todo (later runbook steps)` : ''}`);
process.exit(fails ? 1 : 0);
