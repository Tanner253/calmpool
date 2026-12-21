// Point the public site (and the loop, which follows it) at another network.
//   node tools/site-switch.mjs mainnet --symbol XYZ    after the launch console has saved data/deployment.mainnet.json
//   node tools/site-switch.mjs devnet                  back to devnet
//   add --check to only report what would happen
//
// What it does, in order, stopping at the first problem:
//   1. checks the target network's deployment record; on mainnet also that the pool account exists on
//      chain and belongs to the program (read only: nothing is signed or sent), that one side is SOL,
//      and that the site's RPC relay is configured (EIDOS_RPC_URL on Vercel, by name only; the public
//      fallback in keys/site-rpc.mainnet.txt); and each mint's
//      token program (SPL Token or Token-2022, as pump.fun coins are), recorded so the site builds the
//      right token accounts
//   2. records the coin's ticker in the deployment record (the site shows it; SOL for the other side)
//   3. moves the shown network's published lineage (site/data/gens, certs, lineage.json) aside to
//      data/site-<old>/, and brings back data/site-<new>/ if that network has published before
//   4. writes data/site-cluster.txt and site/data/deployment.json, and builds the site
// It does not deploy and does not restart the loop: it prints the two commands for that.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const to = args[0];
const opt = (k) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const CHECK = args.includes('--check');
const WSOL = 'So11111111111111111111111111111111111111112';
const die = (m) => { console.error(`site-switch: ${m}`); process.exit(1); };
if (to !== 'devnet' && to !== 'mainnet') die('usage: node tools/site-switch.mjs mainnet --symbol XYZ | devnet  [--check]');

process.env.EIDOS_SITE_CLUSTER = ''; // read the file, not an override
const { siteCluster, SITE_CLUSTER_FILE } = await import('../loop/lib/net.mjs');
const from = siteCluster();
const depPath = join(ROOT, 'data', `deployment.${to}.json`);
if (!existsSync(depPath)) die(`no ${depPath.slice(ROOT.length + 1)}${to === 'mainnet' ? ': run the launch console first (launch/MAINNET.md)' : ''}`);
const dep = JSON.parse(readFileSync(depPath, 'utf8'));
for (const k of ['programId', 'pool', 'mintA', 'mintB', 'decimalsA', 'decimalsB', 'vaultA', 'vaultB', 'lpMint', 'authority', 'timelockSlots', 'gen0Cert', 'createdAt']) if (dep[k] === undefined) die(`the deployment record has no ${k}`);
if (dep.cluster && dep.cluster !== to) die(`the record says ${dep.cluster}, not ${to}`);

if (to === 'mainnet') {
  if (dep.mintA !== WSOL && dep.mintB !== WSOL) die('neither side of the pool is SOL');
  const sym = opt('--symbol') || (dep.mintA === WSOL ? dep.symbolB : dep.symbolA);
  if (!sym || !/^[A-Za-z0-9$]{1,12}$/.test(sym)) die('give the coin\'s ticker: --symbol XYZ (letters and digits, up to 12)');
  if (dep.mintA === WSOL) Object.assign(dep, { symbolA: 'SOL', symbolB: sym.replace(/^\$/, '') }); else Object.assign(dep, { symbolA: sym.replace(/^\$/, ''), symbolB: 'SOL' });
  if (!existsSync(join(ROOT, 'keys', 'site-rpc.mainnet.txt')) && !process.env.EIDOS_SITE_RPC) die('put the relay\'s public fallback RPC (https URL) in keys/site-rpc.mainnet.txt');
  if (!existsSync(join(ROOT, 'keys', 'rpc.mainnet.txt')) && !process.env.EIDOS_RPC_MAINNET) console.log('note: no keys/rpc.mainnet.txt; the loop will use the public mainnet RPC, which is slow and rate-limited');
  // the relay's paid upstream: the Vercel variable must exist (names only are listed, never values)
  const env = spawnSync(process.platform === 'win32' ? 'vercel.cmd' : 'vercel', ['env', 'ls', 'production'], { cwd: join(ROOT, 'site'), encoding: 'utf8', shell: process.platform === 'win32' });
  if (env.status === 0 && !/^\s*EIDOS_RPC_URL\s/m.test(env.stdout || '')) console.log('note: EIDOS_RPC_URL is not set on Vercel; the site\'s /api/rpc relay will use the public fallback. Set it: cd site && vercel env add EIDOS_RPC_URL production < ../keys/rpc.mainnet.txt');
  else if (env.status === 0) console.log('site RPC relay: EIDOS_RPC_URL is set on Vercel (production)');
  // read only: the pool must exist and belong to the program
  const rpc = 'https://api.mainnet-beta.solana.com';
  const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [dep.pool, { encoding: 'base64', commitment: 'confirmed' }] }) }).then((x) => x.json()).catch((e) => ({ error: e }));
  const acct = r.result?.value;
  if (!acct) die(`the pool ${dep.pool} was not found on mainnet${r.error ? ` (${r.error.message || r.error})` : ''}`);
  if (acct.owner !== dep.programId) die(`the pool is owned by ${acct.owner}, not the program ${dep.programId}`);
  console.log(`mainnet pool ${dep.pool}: found, owned by the program`);
  const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
  const m = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [[dep.mintA, dep.mintB], { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'confirmed' }] }) }).then((x) => x.json()).catch((e) => ({ error: e }));
  for (const [i, side] of [[0, 'A'], [1, 'B']]) {
    const owner = m.result?.value?.[i]?.owner;
    if (owner !== TOKEN && owner !== T22) die(`mint ${side} ${dep[`mint${side}`]}: ${owner ? `owned by ${owner}, not a token program` : 'not found on mainnet'}`);
    const k = `tokenProgram${side}`;
    if (dep[k] && dep[k] !== owner) die(`the record says mint ${side} uses ${dep[k]}, but on mainnet it is ${owner}`);
    dep[k] = owner;
    console.log(`mint ${side}: ${owner === T22 ? 'Token-2022' : 'SPL Token'}`);
  }
}
dep.cluster = to;

const MOVE = ['gens', 'certs', 'lineage.json'];
const SD = join(ROOT, 'site', 'data');
console.log(`site: ${from} -> ${to}`);
if (from !== to) {
  for (const f of MOVE) if (existsSync(join(SD, f))) console.log(`  move site/data/${f} -> data/site-${from}/${f}`);
  for (const f of MOVE) if (existsSync(join(ROOT, 'data', `site-${to}`, f))) console.log(`  bring back data/site-${to}/${f}`);
}
console.log(`  write ${SITE_CLUSTER_FILE.slice(ROOT.length + 1)} = ${to}, site/data/deployment.json, then build`);
if (CHECK) process.exit(0);

writeFileSync(depPath, JSON.stringify(dep, null, 1));
if (from !== to) {
  const aside = join(ROOT, 'data', `site-${from}`), back = join(ROOT, 'data', `site-${to}`);
  mkdirSync(aside, { recursive: true });
  for (const f of MOVE) {
    if (!existsSync(join(SD, f))) continue;
    rmSync(join(aside, f), { recursive: true, force: true });
    try { renameSync(join(SD, f), join(aside, f)); } catch { cpSync(join(SD, f), join(aside, f), { recursive: true }); rmSync(join(SD, f), { recursive: true, force: true }); }
  }
  for (const f of MOVE) if (existsSync(join(back, f))) { try { renameSync(join(back, f), join(SD, f)); } catch { cpSync(join(back, f), join(SD, f), { recursive: true }); rmSync(join(back, f), { recursive: true, force: true }); } }
}
mkdirSync(dirname(SITE_CLUSTER_FILE), { recursive: true });
writeFileSync(SITE_CLUSTER_FILE, `${to}\n`);
const { publicDeployment } = await import('../loop/lib/publish.mjs');
writeFileSync(join(SD, 'deployment.json'), JSON.stringify(publicDeployment(dep), null, 1));
if (!existsSync(join(SD, 'lineage.json'))) writeFileSync(join(SD, 'lineage.json'), JSON.stringify({ updated: new Date().toISOString(), intervalMin: to === 'mainnet' ? 240 : 60, generations: [] }, null, 1));
const b = spawnSync(process.execPath, [join(ROOT, 'tools', 'site-build.mjs')], { cwd: ROOT, stdio: 'inherit' });
if (b.status !== 0) die('the site build failed; nothing is deployed. Fix it, or switch back with: node tools/site-switch.mjs ' + from);
console.log(`\ndone: the site and the loop now follow ${to}. Next:
  - the loop service notices within a minute (between generations), stops, and starts again on ${to};
    on its first start there it publishes generation 0 and redeploys the site
  - to deploy the site at once instead:  node -e "import('./loop/lib/publish.mjs').then(m=>console.log(m.deploySite().ok))"`);
