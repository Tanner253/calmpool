// The calm launch console: a page on this computer only (127.0.0.1) where the owner connects a wallet
// and clicks through the launch, one wallet approval per step. Never deployed anywhere.
//   double-click "calm Launch Console.cmd" in the repo folder, or: node tools/console/serve.mjs [port]
// What this server does, and nothing else:
//   - serves the page, its script, the fonts, and the program binary (launch/calm_program.so), after
//     checking the binary's hash equals the build recorded in web/data/program.json
//   - tells the page the loop's public address (creating the loop's key in keys/ on first use; the
//     secret never leaves keys/)
//   - on mainnet, signs the one "create the program account" step with the calm vanity address key
//     (keys/program.json), and only a transaction that is exactly that step plus the deploy
//   - saves the finished deployment record to data/deployment.<cluster>.json for the loop
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { Keypair, PublicKey, Transaction, Message, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js';
import { ensureLoopKey } from '../../loop/lib/keys.mjs';
import { LOADER } from './loader.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const PORT = Number(process.argv[2] || 4180);
const CLUSTERS = new Set(['mainnet', 'devnet', 'local']);

// The program binary must be the reproducible build whose hash the verify page publishes.
const soPath = join(ROOT, 'launch', 'calm_program.so');
if (!existsSync(soPath)) { console.error('launch/calm_program.so is missing. Build it in WSL: bash tools/build-program.sh launch'); process.exit(1); }
const so = readFileSync(soPath);
let end = so.length;
while (end > 0 && so[end - 1] === 0) end--;
const soHash = createHash('sha256').update(so.subarray(0, end)).digest('hex');
const recorded = JSON.parse(readFileSync(join(ROOT, 'web', 'data', 'program.json'), 'utf8')).executableHash; // the build the calm site publishes
// or the staged upgrade: the next build, recorded in launch/upgrade.json before the verify page publishes it
const stagedPath = join(ROOT, 'launch', 'upgrade.json');
const staged = existsSync(stagedPath) ? JSON.parse(readFileSync(stagedPath, 'utf8')).executableHash : null;
if (soHash !== recorded && soHash !== staged) { console.error(`launch/calm_program.so hashes to ${soHash}, not the recorded build ${recorded}${staged ? ` nor the staged upgrade ${staged}` : ''}. Not starting.`); process.exit(1); }

// The first fee rule (calm's version 1) and its certificate, by network (client/v1.mjs): mainnet opens on
// its own rule, Certs/Mainnet/Gen0000.lean; devnet and local on the rehearsal rule, Certs/Gen0000.lean.
const { SEEDS, seedOf } = await import('../../client/v1.mjs');
const seedCerts = {};
for (const [net, s] of Object.entries(SEEDS)) {
  const text = readFileSync(join(ROOT, 'proofs', ...s.cert.split('/')));
  if (!text.toString('utf8').includes(s.hex)) { console.error(`proofs/${s.cert} does not certify ${net}'s version 1 fee rule. Not starting.`); process.exit(1); }
  seedCerts[net] = createHash('sha256').update(text).digest('hex');
}
// launch/commitment.json freezes mainnet's rule, its certificate and the build: a repo that drifted from it
// does not start, and the first mainnet deploy (the vanity address's one signature) takes only the committed build
const { readCommitment, commitmentProblems } = await import('../commitment.mjs');
const COMMIT = readCommitment();
const drift = commitmentProblems(COMMIT, { ruleHex: SEEDS.mainnet.hex, certBytes: readFileSync(join(ROOT, 'proofs', ...SEEDS.mainnet.cert.split('/'))), executableHash: recorded });
if (drift.length) { console.error(`The repo no longer matches launch/commitment.json: ${drift.join('; ')}. Not starting.`); process.exit(1); }
const seedFor = (cluster) => ({ genome: seedOf(cluster).hex, cert: seedCerts[cluster === 'mainnet' ? 'mainnet' : 'devnet'], path: `proofs/${seedOf(cluster).cert}` });

const vanityPath = join(ROOT, 'keys', 'program.json');
const vanity = existsSync(vanityPath) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(vanityPath, 'utf8')))) : null;

const bundle = (await build({
  entryPoints: [join(HERE, 'console.mjs')], bundle: true, write: false, format: 'esm', minify: true, target: ['es2022'],
  platform: 'browser', define: { 'process.env.NODE_DEBUG': 'false', global: 'globalThis' }, logLevel: 'warning',
})).outputFiles[0].contents;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((ok, bad) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 64 * 1024) { bad(new Error('too large')); req.destroy(); } }); req.on('end', () => ok(s)); });

/** Sign with the vanity key only a transaction that creates that program account and deploys into it. */
function signVanity(messageB64) {
  const msg = Message.from(Buffer.from(messageB64, 'base64'));
  const tx = Transaction.populate(msg);
  const p = vanity.publicKey;
  const ixs = tx.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId));
  if (ixs.length !== 2) throw new Error('not a deploy');
  const [create, dep] = ixs;
  if (!create.programId.equals(SystemProgram.programId) || create.data.readUInt32LE(0) !== 0 || !create.keys[1].pubkey.equals(p)) throw new Error('not a program account creation');
  if (Number(create.data.readBigUInt64LE(12)) !== 36 || !new PublicKey(create.data.subarray(20, 52)).equals(LOADER)) throw new Error('wrong program account');
  if (!dep.programId.equals(LOADER) || dep.data.readUInt32LE(0) !== 2 || !dep.keys[2].pubkey.equals(p)) throw new Error('not a deploy of this program');
  tx.partialSign(vanity);
  return tx.signatures.find((s) => s.publicKey.equals(p)).signature.toString('base64');
}

// keys/rpc.<network>.txt: a private RPC (one https URL a line). The page reaches it through /rpc/<network>
// so the URL, which carries its key, never reaches the browser or the screen.
const privateRpc = (cluster) => {
  const f = join(ROOT, 'keys', `rpc.${cluster}.txt`);
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').map((s) => s.trim()).find((s) => /^https:\/\//.test(s)) || null : null;
};

createServer(async (req, res) => {
  try {
    // only this computer, only this page (refuses other sites' requests and DNS-rebinding tricks)
    const host = req.headers.host || '';
    if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) { res.writeHead(403).end(); return; }
    const url = new URL(req.url, `http://${host}`);
    if (req.method === 'POST') {
      if (req.headers.origin !== `http://${host}` || !/^application\/json/.test(req.headers['content-type'] || '')) { res.writeHead(403).end(); return; }
      const raw = await body(req);
      const rpcNet = url.pathname.match(/^\/rpc\/(mainnet|devnet)$/)?.[1];
      if (rpcNet) {
        const to = privateRpc(rpcNet);
        if (!to) return json(res, 404, { error: `no keys/rpc.${rpcNet}.txt` });
        const r = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw, signal: AbortSignal.timeout(60_000) });
        res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      const b = JSON.parse(raw);
      if (url.pathname === '/api/sign-program') {
        if (b.cluster !== 'mainnet' || !vanity) return json(res, 400, { error: 'the vanity address is used on mainnet only' });
        if (vanity.publicKey.toBase58() !== COMMIT.programId) return json(res, 400, { error: 'keys/program.json is not the committed program address (launch/commitment.json)' });
        if (soHash !== COMMIT.program.executableHash) return json(res, 400, { error: 'the first mainnet deploy uses only the committed build (launch/commitment.json); this binary is a staged upgrade' });
        return json(res, 200, { signature: signVanity(b.message) });
      }
      if (url.pathname === '/api/save') {
        if (!CLUSTERS.has(b.cluster) || typeof b.record !== 'object') return json(res, 400, { error: 'bad record' });
        const r = b.record;
        for (const k of ['programId', 'pool', 'mintA', 'mintB', 'vaultA', 'vaultB', 'lpMint', 'authority']) new PublicKey(r[k]);
        // the loop reads data/deployment.<network>.json; never replace a record of a different pool
        let file = join(ROOT, 'data', `deployment.${b.cluster}.json`);
        if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).pool !== r.pool) file = join(ROOT, 'data', `deployment.${b.cluster}.${r.pool.slice(0, 8)}.json`);
        mkdirSync(join(ROOT, 'data'), { recursive: true }); // a fresh checkout has no data/ yet
        writeFileSync(file, JSON.stringify(r, null, 1));
        return json(res, 200, { saved: file.slice(ROOT.length + 1) });
      }
      res.writeHead(404).end(); return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') { res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'", 'x-content-type-options': 'nosniff' }); res.end(readFileSync(join(HERE, 'index.html'))); return; }
    if (url.pathname === '/console.js') { res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' }); res.end(bundle); return; }
    if (url.pathname === '/program.so') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }); res.end(so); return; }
    if (url.pathname === '/api/info') {
      const cluster = url.searchParams.get('cluster');
      if (!CLUSTERS.has(cluster)) return json(res, 400, { error: 'unknown network' });
      return json(res, 200, {
        cluster, program: { bytes: so.length, hash: soHash, staged: soHash === staged && soHash !== recorded }, loopKey: ensureLoopKey(cluster),
        seed: seedFor(cluster), vanity: cluster === 'mainnet' && vanity ? vanity.publicKey.toBase58() : null,
        rpc: CLUSTERS.has(cluster) && cluster !== 'local' && privateRpc(cluster) ? `/rpc/${cluster}` : null,
      });
    }
    const m = url.pathname.match(/^\/assets\/(fonts\/[\w.-]+\.woff2|img\/[\w.-]+\.(?:png|webp|svg))$/);
    if (m) { const f = join(ROOT, 'site', 'assets', m[1]); if (existsSync(f)) { res.writeHead(200, { 'content-type': TYPES[f.slice(f.lastIndexOf('.'))] }); res.end(readFileSync(f)); return; } }
    res.writeHead(404).end('not found');
  } catch (e) {
    json(res, 500, { error: String(e.message || e).slice(0, 200) });
  }
}).listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log(`calm launch console: ${url}  (this computer only; close this window to stop it)`);
  console.log(`program binary ${so.length} bytes, executable hash ${soHash}`);
  if (!process.argv.includes('--no-open') && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
});
