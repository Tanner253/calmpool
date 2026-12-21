// Post-quantum signed generations (site-src/pq.mjs): both signatures verify, any change to the
// statement, the context or the key fails, and a statement must say what the record says. With fixed
// seeds, so no key is touched. Also checks the published signatures against the committed keys, when
// site/data/pq exists.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { signStatement, verifySigned, generationStatement, rejectionStatement, matchesRecord, canonical, toHex, fingerprint } from '../site-src/pq.mjs';

const ROOT = join(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };

const seed = (n, b) => new Uint8Array(n).fill(b);
const a = ml_dsa65.keygen(seed(32, 1)), b = slh_dsa_sha2_128s.keygen(seed(48, 2));
const secret = { mlDsa65: a.secretKey, slhDsa: b.secretKey };
const keys = { mlDsa65: { publicKey: toHex(a.publicKey) }, slhDsa: { publicKey: toHex(b.publicKey) } };
const rec = { gen: 1, parentGen: 0, genome: '4547aa', cert: { name: 'Gen0001', hash: 'ab'.repeat(32) }, activatedAt: 't', chain: { cluster: 'mainnet', programId: 'P', pool: 'Q', proposeTx: 'x', activateTx: 'y', activeSlot: 5 } };
const st = generationStatement(rec, '2026-12-19T00:00:00.000Z');
const signed = signStatement(secret, st);
let v = verifySigned(keys, signed);
ok(v.mlDsa65 && v.slhDsa && v.digest, 'both signatures verify');
ok(canonical({ b: 1, a: [2, { d: 3, c: 4 }] }) === '{"a":[2,{"c":4,"d":3}],"b":1}', 'canonical JSON sorts keys');
v = verifySigned(keys, { ...signed, statement: { ...st, genome: '4547ab' } });
ok(!v.mlDsa65 && !v.slhDsa, 'a changed genome fails both');
v = verifySigned(keys, { ...signed, statement: { ...st, gen: 2 } });
ok(!v.mlDsa65 && !v.slhDsa, 'a changed generation fails both');
const other = { mlDsa65: { publicKey: toHex(ml_dsa65.keygen(seed(32, 9)).publicKey) }, slhDsa: { publicKey: toHex(slh_dsa_sha2_128s.keygen(seed(48, 9)).publicKey) } };
v = verifySigned(other, signed);
ok(!v.mlDsa65 && !v.slhDsa, 'another key fails both');
const msg = new TextEncoder().encode(canonical(st));
ok(!ml_dsa65.verify(Uint8Array.from(atob(signed.sig.mlDsa65), (c) => c.charCodeAt(0)), msg, a.publicKey, { context: new TextEncoder().encode('other') }), 'another context fails');
v = verifySigned(keys, { ...signed, sig: { ...signed.sig, slhDsa: signed.sig.mlDsa65 } });
ok(v.mlDsa65 && !v.slhDsa, 'each scheme is checked on its own');
ok(matchesRecord(st, rec) && !matchesRecord(st, { ...rec, genome: '00' }) && !matchesRecord(st, { ...rec, cert: { hash: '00' } }), 'statement must match the record');
const att = { gen: 2, defender: 1, genome: 'cc', reason: 'held-out', heldOut: { challenger: 25, defender: 26 }, at: 'z' };
const rs = rejectionStatement({ cluster: 'mainnet', programId: 'P', pool: 'Q' }, att, 's');
ok(rs.kind === 'rejection' && rs.heldOut.challenger === 25 && matchesRecord(rs, att) && !matchesRecord(rs, { ...att, at: 'w' }), 'rejection statement');

// the published signatures, against the committed keys
const dir = join(ROOT, 'site', 'data', 'pq'), pubFile = join(ROOT, 'pq', 'keys.mainnet.json');
if (existsSync(join(dir, 'index.json')) && existsSync(pubFile)) {
  const pub = JSON.parse(readFileSync(pubFile, 'utf8'));
  ok(fingerprint(pub.mlDsa65.publicKey) === pub.mlDsa65.fingerprint && fingerprint(pub.slhDsa.publicKey) === pub.slhDsa.fingerprint, 'committed fingerprints');
  const idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  for (const r of idx.records) {
    const s = JSON.parse(readFileSync(join(dir, r.file), 'utf8'));
    const w = verifySigned(pub, s);
    ok(w.mlDsa65 && w.slhDsa && w.digest, `published ${r.file} verifies`);
  }
}
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
