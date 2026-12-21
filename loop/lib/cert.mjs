// Per-generation Lean certificates: write the file, build it with lake, hash it.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { decode, feeOf, toHex, volMonotone } from '../../client/math.mjs';
import { ROOT } from './paths.mjs';
import { cluster } from './net.mjs';

const PROOFS = join(ROOT, 'proofs');
const LAKE = process.platform === 'win32' ? join(process.env.USERPROFILE, '.elan', 'bin', 'lake.exe') : 'lake';

// Devnet certificates are Certs/GenNNNN.lean; local-validator runs write Certs/LocalNNNN.lean so a test
// can never overwrite a certificate whose hash is on devnet. Mainnet keeps its own folder,
// Certs/Mainnet/GenNNNN.lean, generation 0 included: mainnet opens on its own seed rule and certificate
// (client/v1.mjs), Certs/Mainnet/Gen0000.lean, whose hash the launch console puts on chain.
const C = cluster();
const PREFIX = C === 'local' ? 'Local' : 'Gen';
const sub = () => (C === 'mainnet' ? 'Mainnet' : null);
export const certName = (gen) => `${PREFIX}${String(gen).padStart(4, '0')}`;
// Another pool's certificates (loop/lib/multipool.mjs): `scope` is the pool's address, and its
// generations live in Certs/Pools/P<pool>/, apart from the $EIDOS pool's and from every other pool's.
const dirs = (gen, scope) => (scope ? ['Pools', `P${scope}`] : sub(gen) ? [sub(gen)] : []);
export const certModule = (gen, scope) => ['Certs', ...dirs(gen, scope), certName(gen)].join('.');
export const certPath = (gen, scope) => join(PROOFS, 'Certs', ...dirs(gen, scope), `${certName(gen)}.lean`);

const pct = (ppm) => `${(ppm / 10000).toFixed(4)}%`;

/** Sample points whose fee values the certificate states and the kernel checks. */
export function samplePoints() {
  return [
    { name: 'fee_calm', vol: 0, drift: 0, dir: 'a2b', what: 'calm market, no drift' },
    { name: 'fee_vol200', vol: 200, drift: 0, dir: 'a2b', what: 'volatility 200 bps' },
    { name: 'fee_vol1000', vol: 1000, drift: 0, dir: 'a2b', what: 'volatility 1,000 bps' },
    { name: 'fee_vol5000', vol: 5000, drift: 0, dir: 'a2b', what: 'volatility 5,000 bps' },
    { name: 'fee_with_move', vol: 400, drift: -300, dir: 'a2b', what: 'selling A while A has fallen 300 bps (with the move)' },
    { name: 'fee_against_move', vol: 400, drift: -300, dir: 'b2a', what: 'buying A while A has fallen 300 bps (against the move)' },
  ];
}

/** The certificate text for one generation. Deterministic in (gen, genome bytes). */
export function certText(gen, bytes, scope) {
  const g = decode(bytes);
  if (!g) throw new Error('fee rule does not decode');
  const mod = certModule(gen, scope);
  const mono = volMonotone(g);
  const lines = [];
  lines.push('import Calm');
  lines.push('open Calm');
  lines.push('');
  lines.push('/-!');
  lines.push(scope ? `# Certificate for version ${gen + 1} of the fee rule of pool ${scope}` : `# Certificate for version ${gen + 1} of the fee rule`);
  lines.push('');
  lines.push(`Fee rule (hex): ${toHex(bytes)}`);
  lines.push('');
  lines.push('The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every');
  lines.push('theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.');
  lines.push('-/');
  lines.push(`namespace ${mod}`);
  lines.push('');
  lines.push(`/-- The exact 80 bytes submitted on chain for version ${gen + 1}. -/`);
  lines.push(`def rule : List Nat := [${Array.from(bytes).join(', ')}]`);
  lines.push('');
  lines.push('/-- The bytes decode, and the fee rule lies inside the allowed range. -/');
  lines.push('theorem decodes : (decode rule).isSome = true := by decide');
  lines.push('');
  lines.push('/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool');
  lines.push('    receives exactly the input and pays exactly the output, and the fee stays inside');
  lines.push(`    [${pct(g.feeMin)}, ${pct(g.feeMax)}], itself inside the hard limits [0.0100%, 10.0000%]. -/`);
  lines.push('theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes');
  if (mono) {
    lines.push('');
    lines.push('/-- The fee never falls as volatility rises, whatever the drift and direction. -/');
    lines.push('theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)');
  }
  for (const p of samplePoints()) {
    const f = feeOf(g, p.vol, p.drift, p.dir);
    lines.push('');
    lines.push(`/-- Fee for ${p.what}: ${pct(f)}. -/`);
    lines.push(`theorem ${p.name} : feeAt rule ${p.vol} (${p.drift}) .${p.dir === 'a2b' ? 'aToB' : 'bToA'} = ${f} := by decide`);
  }
  lines.push('');
  lines.push(`end ${mod}`);
  lines.push('');
  lines.push(`#print axioms ${mod}.safe`);
  if (mono) lines.push(`#print axioms ${mod}.monotone`);
  lines.push(`#print axioms ${mod}.fee_with_move`);
  lines.push('');
  return lines.join('\n');
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * Write the certificate and check it with `lake build`. Returns { name, path, text, hash, ok, log, seconds, samples }.
 * The hash is SHA-256 of the file bytes, the value submitted on chain.
 */
export function buildCert(gen, bytes, scope) {
  const text = certText(gen, bytes, scope);
  const path = certPath(gen, scope);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  const t0 = Date.now();
  const r = spawnSync(LAKE, ['build', certModule(gen, scope), '-v'], { cwd: PROOFS, encoding: 'utf8', maxBuffer: 64 << 20 });
  const seconds = (Date.now() - t0) / 1000;
  const raw = `${r.stdout || ''}${r.stderr || ''}`;
  const log = raw
    .split(/\r?\n/)
    .filter((l) => !l.startsWith('trace:') && l.trim() !== '')
    .map((l) => l.replace(/[A-Za-z]:\\[^ ]*\\proofs\\/g, 'proofs/').replace(/\\/g, '/'))
    .join('\n');
  const g = decode(bytes);
  const samples = samplePoints().map((p) => ({ ...p, fee: feeOf(g, p.vol, p.drift, p.dir) }));
  return { name: certName(gen), path, text, hash: sha256(readFileSync(path)), ok: r.status === 0, log, seconds, samples, monotone: volMonotone(g) };
}
