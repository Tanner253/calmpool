// Builds the replay simulator for the browser (engine/sim-wasm: the same calm-sim library the loop
// scores with) into site-src/fee-lab/calm-sim.wasm, and records which sources it was built from.
//   node tools/sim-wasm.mjs           build (needs: rustup target add wasm32-unknown-unknown)
//   node tools/sim-wasm.mjs --check   exit 1 if the committed module is older than its sources
// The site build copies the committed module; tests/fee-lab.mjs runs --check, so a change to the
// simulator or the core cannot ship to /lab without a rebuild.
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, copyFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm');
const META = join(ROOT, 'site-src', 'fee-lab', 'calm-sim.json');
const sha = (b) => createHash('sha256').update(b).digest('hex');

export function sourcesHash() {
  const files = [];
  for (const dir of ['core/src', 'engine/sim/src', 'engine/sim-wasm/src']) {
    for (const f of readdirSync(join(ROOT, dir))) if (f.endsWith('.rs')) files.push(join(ROOT, dir, f));
  }
  files.push(join(ROOT, 'core', 'Cargo.toml'), join(ROOT, 'engine', 'sim', 'Cargo.toml'), join(ROOT, 'engine', 'sim-wasm', 'Cargo.toml'));
  const h = createHash('sha256');
  for (const f of files.sort()) {
    h.update(relative(ROOT, f).replace(/\\/g, '/') + '\0');
    h.update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n') + '\0');
  }
  return h.digest('hex');
}

if (process.argv.includes('--check')) {
  const m = existsSync(META) ? JSON.parse(readFileSync(META, 'utf8')) : null;
  const ok = m && existsSync(OUT) && m.sources === sourcesHash() && m.wasm === sha(readFileSync(OUT));
  console.log(ok ? 'calm-sim.wasm matches its sources' : 'calm-sim.wasm is stale or missing: run node tools/sim-wasm.mjs');
  process.exit(ok ? 0 : 1);
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = spawnSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'calm-sim-wasm'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  copyFileSync(join(ROOT, 'target', 'wasm32-unknown-unknown', 'release', 'calm_sim_wasm.wasm'), OUT);
  const rustc = execFileSync('rustc', ['-V'], { encoding: 'utf8' }).trim();
  writeFileSync(META, `${JSON.stringify({ sources: sourcesHash(), wasm: sha(readFileSync(OUT)), rustc }, null, 1)}\n`);
  console.log(`calm-sim.wasm: ${readFileSync(OUT).length} bytes (${rustc})`);
}
