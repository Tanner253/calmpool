// Generation 0's seed rule (loop/lib/genesis.mjs seedBytes), offline: it must come from the chain,
// the pool's own genome at generation 0, or after that the generation 0 certificate whose sha256 the
// pool's history stores. A certificate that does not match is refused.
//   node tests/genesis.mjs
process.env.EIDOS_CLUSTER = 'mainnet';
const { readFileSync } = await import('node:fs');
const { seedBytes } = await import('../loop/lib/genesis.mjs');
const lr = JSON.parse(readFileSync(new URL('../web/data/launch-rule.json', import.meta.url), 'utf8'));
const CERT = lr.certificate.sha256; // 7f63ea2b…, the hash the mainnet pool stores for generation 0
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };
const throws = (f, re, m) => { try { f(); ok(false, `${m}: did not throw`); } catch (e) { ok(re.test(e.message), `${m}: ${e.message}`); } };

const g0 = Buffer.alloc(80, 7);
ok(seedBytes({ generation: 0, genome: g0, history: [] }).equals(g0), 'at generation 0: the pool\'s own genome');
const later = seedBytes({ generation: 1, genome: Buffer.alloc(80), history: [{ generation: 0, slot: 483984718, cert: CERT }] });
ok(later.toString('hex') === lr.rule.hex, 'after generation 0: the rule in Certs/Mainnet/Gen0000.lean = the launch rule');
throws(() => seedBytes({ generation: 1, history: [{ generation: 0, cert: 'afa05815ae935831f2d6f9930af2a63c6d9cf0644b44f3d4fce51f0ada4ba559' }] }), /hashes to 7f63ea2b.*stores afa05815/, 'a certificate the pool does not store is refused');
throws(() => seedBytes({ generation: 3, history: [{ generation: 1, cert: CERT }] }), /no longer holds generation 0/, 'no generation 0 in the history');
console.log(`genesis: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
