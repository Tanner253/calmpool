// Post-quantum signing, by hand (the loop signs new records itself; loop/lib/pq-sign.mjs).
//   node tools/pq-sign.mjs --keygen     make the cluster's key: seeds to ~/.calm-cold/pq.<cluster>.json
//                                       (never printed), public keys to pq/keys.<cluster>.json
//   node tools/pq-sign.mjs --backfill   sign every published generation, each one's proposal, and every
//                                       rejected challenger that has no signature yet
//   node tools/pq-sign.mjs --check      verify everything in site/data/pq against the committed keys
// The cluster is the loop's (EIDOS_CLUSTER). A backfilled statement carries the time it was signed, so
// it never claims to have been signed when the record was made.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { cluster } from '../loop/lib/net.mjs';
import { siteData } from '../loop/lib/paths.mjs';
import { keygen, loadKey, signAndPublish, publicPath } from '../loop/lib/pq-sign.mjs';
import { generationStatement, proposalStatement, rejectionStatement, verifySigned, matchesRecord, fingerprint } from '../site-src/pq.mjs';

const C = cluster();
const arg = process.argv[2];
const dir = siteData();
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

if (arg === '--keygen') {
  const doc = keygen(C, (n) => new Uint8Array(randomBytes(n)));
  console.log(`made the ${C} post-quantum key; seeds stored outside the repository`);
  console.log(`ML-DSA-65 fingerprint ${doc.mlDsa65.fingerprint}`);
  console.log(`SLH-DSA-SHA2-128s fingerprint ${doc.slhDsa.fingerprint}`);
  console.log(`public keys: ${publicPath(C)}`);
} else if (arg === '--backfill') {
  if (!loadKey(C)) throw new Error(`no post-quantum key for ${C}: run --keygen first`);
  const idx = existsSync(join(dir, 'pq', 'index.json')) ? read(join(dir, 'pq', 'index.json')) : { records: [] };
  const have = new Set(idx.records.map((r) => r.file));
  const now = () => new Date().toISOString();
  const gens = readdirSync(join(dir, 'gens')).filter((f) => /^Gen\d{4}\.json$/.test(f)).sort();
  for (const f of gens) {
    const rec = read(join(dir, 'gens', f));
    const chain = rec.chain;
    if (rec.chain?.proposeTx && !have.has(`proposal-${String(rec.gen).padStart(4, '0')}.json`)) {
      const r = signAndPublish(proposalStatement(chain, { gen: Number(rec.gen), genomeHex: rec.genome, record: rec }, now()));
      console.log(`signed proposal ${rec.gen}: ${r.file}`);
    }
    if (!have.has(`generation-${String(rec.gen).padStart(4, '0')}.json`)) {
      const r = signAndPublish(generationStatement(rec, now()));
      console.log(`signed generation ${rec.gen}: ${r.file}`);
    }
  }
  const attempts = existsSync(join(dir, 'attempts.json')) ? read(join(dir, 'attempts.json')) : [];
  const dep = read(join(dir, 'deployment.json'));
  const count = {};
  for (const a of attempts) {
    const i = (count[a.gen] = (count[a.gen] || 0) + 1);
    if (have.has(`rejection-${String(a.gen).padStart(4, '0')}-${String(i).padStart(2, '0')}.json`)) continue;
    const r = signAndPublish(rejectionStatement({ cluster: C, programId: dep.programId, pool: dep.pool }, a, now()), i);
    console.log(`signed rejected challenger ${a.gen} #${i}: ${r.file}`);
  }
} else if (arg === '--check') {
  const keys = read(publicPath(C));
  const served = read(join(dir, 'pq', 'keys.json'));
  for (const id of ['mlDsa65', 'slhDsa']) if (served[id].publicKey !== keys[id].publicKey || fingerprint(keys[id].publicKey) !== keys[id].fingerprint) throw new Error(`${id}: published key differs from the committed one`);
  const idx = read(join(dir, 'pq', 'index.json'));
  const attempts = existsSync(join(dir, 'attempts.json')) ? read(join(dir, 'attempts.json')) : [];
  let bad = 0;
  for (const r of idx.records) {
    const s = read(join(dir, 'pq', r.file));
    const v = verifySigned(keys, s);
    const rec = r.kind === 'rejection' ? attempts.filter((a) => a.gen === r.gen)[r.i - 1] : existsSync(join(dir, 'gens', `Gen${String(r.gen).padStart(4, '0')}.json`)) ? read(join(dir, 'gens', `Gen${String(r.gen).padStart(4, '0')}.json`)) : null;
    const m = rec ? matchesRecord(s.statement, rec) : r.kind === 'proposal';
    const ok = v.mlDsa65 && v.slhDsa && v.digest && m;
    if (!ok) bad++;
    console.log(`${ok ? 'ok ' : 'BAD'} ${r.file}  ML-DSA-65 ${v.mlDsa65 ? 'valid' : 'INVALID'}  SLH-DSA ${v.slhDsa ? 'valid' : 'INVALID'}  record ${m ? 'matches' : 'DIFFERS'}`);
  }
  if (bad) { console.log(`${bad} failed`); process.exit(1); }
  console.log(`all ${idx.records.length} signed records verify`);
} else {
  console.log('usage: node tools/pq-sign.mjs --keygen | --backfill | --check');
  process.exit(2);
}
