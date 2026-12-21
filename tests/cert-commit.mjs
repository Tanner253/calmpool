// tools/cert-commit.mjs's decision, offline: a new certificate is committed only when its sha256 is the
// chain's for its generation (history, active or waiting), with byte-identical published copies; a changed
// committed certificate, a wrong hash, an unknown generation or a differing copy are refused.
import { verify, sha256 } from '../tools/cert-commit.mjs';

let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };

const g1 = Buffer.from('-- certificate for generation 1\n'), g2 = Buffer.from('-- certificate for generation 2\n');
const g3 = Buffer.from('-- certificate for generation 3\n');
const pool = {
  generation: 2, cert: sha256(g2),
  pending: { cert: sha256(g3), eta: 900n },
  history: [{ generation: 1, slot: 100n, cert: sha256(g1) }, { generation: 2, slot: 200n, cert: sha256(g2) }],
};
const files = (extra = {}) => ({
  'proofs/Certs/Mainnet/Gen0001.lean': g1, 'proofs/Certs/Mainnet/Gen0002.lean': g2, 'proofs/Certs/Mainnet/Gen0003.lean': g3,
  'web/source/lean/Certs/Mainnet/Gen0002.lean': g2, 'web/source/v3.lean': g2, ...extra,
});
const run = (status, extra) => { const f = files(extra); return verify({ status, pool, read: (p) => f[p] ?? null }); };
const P = (n) => `proofs/Certs/Mainnet/Gen000${n}.lean`;

{
  const r = run([{ path: P(1), code: '??' }]);
  check(r.ok.length === 1 && r.ok[0].where.startsWith('history') && r.ok[0].paths.length === 1, 'generation 1 from the history ring, no copies yet');
}
{
  const r = run([{ path: P(2), code: '??' }]);
  check(r.ok.length === 1 && r.ok[0].paths.join() === [P(2), 'web/source/lean/Certs/Mainnet/Gen0002.lean', 'web/source/v3.lean'].join(), 'the active generation commits with both published copies');
}
{
  const r = run([{ path: P(3), code: '??' }]);
  check(r.ok.length === 1 && r.ok[0].where.startsWith('waiting'), 'the waiting rule (generation + 1) is accepted');
}
{
  const r = run([{ path: P(2), code: '??' }], { 'proofs/Certs/Mainnet/Gen0002.lean': Buffer.from('tampered') });
  check(r.ok.length === 0 && /not the chain's/.test(r.refused[0]?.why), 'a hash the chain does not hold is refused');
}
{
  const r = run([{ path: P(2), code: '??' }], { 'web/source/v3.lean': Buffer.from('other') });
  check(r.ok.length === 0 && /differs/.test(r.refused[0]?.why), 'a published copy that differs is refused');
}
{
  const r = run([{ path: P(1), code: ' M' }]);
  check(r.ok.length === 0 && /never may/.test(r.refused[0]?.why), 'a changed committed certificate is refused');
}
{
  const r = run([{ path: 'proofs/Certs/Mainnet/Gen0009.lean', code: '??' }], { 'proofs/Certs/Mainnet/Gen0009.lean': g1 });
  check(r.ok.length === 0 && /no certificate for generation 9/.test(r.refused[0]?.why), 'an unknown generation is refused');
}
{
  const r = run([{ path: 'proofs/Certs/Gen0004.lean', code: '??' }, { path: P(3), code: '??' }]);
  check(r.ok.length === 1 && r.refused.length === 0, 'paths outside proofs/Certs/Mainnet are ignored');
}

console.log(`cert-commit: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
