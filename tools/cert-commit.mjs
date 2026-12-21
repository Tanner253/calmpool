// Commit the loop's new mainnet certificates, each only after the chain vouches for it. The loop writes
// proofs/Certs/Mainnet/Gen<NNNN>.lean and publishes it through the tree store, but never commits (it runs
// unattended in a tree other sessions edit). Whoever deploys runs this first:
//   node tools/cert-commit.mjs [--dry-run]
// For each new Gen<NNNN>.lean (untracked), the file's sha256 must equal the certificate hash the pool holds
// on chain for generation NNNN: in its history, as its active rule, or as its waiting rule (generation + 1
// of the active one). Its published copies, when the build made them (web/source/lean/Certs/Mainnet/
// Gen<NNNN>.lean and web/source/v<NNNN+1>.lean), must be byte-identical, and go in the same commit with the
// regenerated web/source/lean/index.html. A committed certificate that changed is refused: it never may.
// Only these paths are committed; anything else staged or changed stays as it is. Reads mainnet, sends nothing.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CERT_DIR = 'proofs/Certs/Mainnet';
const NAME = /^proofs\/Certs\/Mainnet\/Gen(\d{4})\.lean$/;
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** The certificate hash the chain holds for each generation, from a decoded pool (client/state.mjs). */
export function chainCerts(pool) {
  const m = new Map();
  for (const h of pool.history || []) m.set(Number(h.generation), { cert: h.cert, where: `history (activated at slot ${h.slot})` });
  m.set(Number(pool.generation), { cert: pool.cert, where: 'active' });
  if (pool.pending) m.set(Number(pool.generation) + 1, { cert: pool.pending.cert, where: `waiting (eta slot ${pool.pending.eta})` });
  return m;
}

/**
 * Decide, for each changed certificate path, whether it may be committed.
 * status: [{ path, code }] from git status --porcelain ('??' new, anything else changed);
 * read(path) -> Buffer | null. Returns { ok: [{ gen, sha, where, paths }], refused: [{ path, why }] }.
 */
export function verify({ status, pool, read }) {
  const chain = chainCerts(pool);
  const ok = [], refused = [];
  for (const { path, code } of status) {
    const m = NAME.exec(path);
    if (!m) continue;
    const gen = Number(m[1]);
    if (code !== '??') { refused.push({ path, why: 'a committed certificate changed: it never may' }); continue; }
    const body = read(path);
    if (!body) { refused.push({ path, why: 'unreadable' }); continue; }
    const sha = sha256(body), on = chain.get(gen);
    if (!on) { refused.push({ path, why: `the chain has no certificate for generation ${gen} (active ${pool.generation}${pool.pending ? ', one waiting' : ''}, history ${(pool.history || []).map((h) => h.generation).join(',') || 'none'})` }); continue; }
    if (on.cert !== sha) { refused.push({ path, why: `sha256 ${sha.slice(0, 12)}… is not the chain's ${on.cert.slice(0, 12)}… for generation ${gen}` }); continue; }
    const paths = [path];
    let bad = null;
    for (const copy of [`web/source/lean/Certs/Mainnet/Gen${m[1]}.lean`, `web/source/v${gen + 1}.lean`]) {
      const c = read(copy);
      if (c == null) continue;
      if (!c.equals(body)) { bad = `${copy} differs from the certificate`; break; }
      paths.push(copy);
    }
    if (bad) { refused.push({ path, why: bad }); continue; }
    ok.push({ gen, sha, where: on.where, paths });
  }
  return { ok, refused };
}

async function main() {
  const dry = process.argv.includes('--dry-run');
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  const status = git('status', '--porcelain', '--untracked-files=all', '--', CERT_DIR, 'web/source').split('\n').filter(Boolean)
    .map((l) => ({ code: l.slice(0, 2), path: l.slice(3).trim() }));
  const certs = status.filter((s) => NAME.test(s.path));
  if (!certs.length) { console.log('no new mainnet certificates'); return; }
  const recFile = [join(ROOT, 'data', 'deployment.mainnet.json'), join(ROOT, 'web', 'data', 'deployment.mainnet.json')].find(existsSync);
  if (!recFile) throw new Error('no mainnet record (data/deployment.mainnet.json)');
  const rec = JSON.parse(readFileSync(recFile, 'utf8'));
  const rpc = readFileSync(join(ROOT, 'keys', 'rpc.mainnet.txt'), 'utf8').split(/\r?\n/)[0].trim(); // never printed
  const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [rec.pool, { encoding: 'base64', commitment: 'finalized' }] }) });
  const j = await r.json();
  if (!j.result?.value) throw new Error(`could not read pool ${rec.pool}`);
  const { decodePool } = await import(pathToFileURL(join(ROOT, 'client', 'state.mjs')).href);
  const pool = decodePool(Buffer.from(j.result.value.data[0], 'base64'));
  const read = (p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p)) : null);
  const { ok, refused } = verify({ status: certs, pool, read });
  for (const x of refused) console.log(`  refused ${x.path}: ${x.why}`);
  for (const x of ok) console.log(`  ok      Gen${String(x.gen).padStart(4, '0')}.lean sha256 ${x.sha.slice(0, 12)}… = the chain's (${x.where}); with ${x.paths.length - 1} published cop${x.paths.length === 2 ? 'y' : 'ies'}`);
  if (!ok.length) { process.exitCode = refused.length ? 1 : 0; return; }
  const paths = ok.flatMap((x) => x.paths);
  if (status.some((s) => s.path === 'web/source/lean/index.html')) paths.push('web/source/lean/index.html');
  if (dry) { console.log(`dry run: would commit ${paths.join(', ')}`); return; }
  git('add', '--', ...paths);
  const gens = ok.map((x) => `Gen${String(x.gen).padStart(4, '0')} (sha256 ${x.sha.slice(0, 8)}…, ${x.where.split(' ')[0]})`).join(', ');
  git('-c', 'user.name=calm', '-c', 'user.email=calm@localhost', 'commit', '--only', '-m', `mainnet certificates verified on chain: ${gens}`, '--', ...paths);
  console.log(`committed ${git('log', '-1', '--format=%h').trim()}: ${paths.join(', ')}`);
  if (refused.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
