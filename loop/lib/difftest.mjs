// A differential-test sample before each proposal: the program's Rust core against the Lean reference.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, DATA } from './paths.mjs';

const DIFFTEST = process.platform === 'win32' ? join(ROOT, 'target', 'x86_64-pc-windows-gnu', 'release', 'calm-difftest.exe') : join(ROOT, 'target', 'release', 'calm-difftest');
const LEAN_REF = join(ROOT, 'proofs', '.lake', 'build', 'bin', process.platform === 'win32' ? 'calmref.exe' : 'calmref');

export function difftest(seed) {
  const out = join(DATA, 'cache', `difftest-${seed}.json`);
  const t0 = Date.now();
  const r = spawnSync(DIFFTEST, ['--scale', '0.02', '--seed', String(seed), '--lean', LEAN_REF, '--json', out], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0 || !existsSync(out)) return { ok: false, seconds: (Date.now() - t0) / 1000 };
  const j = JSON.parse(readFileSync(out, 'utf8'));
  return { ok: j.mismatches === 0, ...j };
}
