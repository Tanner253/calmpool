// Kill the loop at every step of a generation, restart it, and check that it finishes that generation
// exactly once with nothing left pending. Local validator only; uses cached market data.
//   EIDOS_CLUSTER=local EIDOS_TIMELOCK=20 node loop/setup.mjs && EIDOS_CLUSTER=local node tests/crash-recovery.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connection, deployment, readPool } from '../loop/lib/chain.mjs';
import { ROOT, DATA, siteData } from '../loop/lib/paths.mjs';
import { certName } from '../loop/lib/cert.mjs';

if ((process.env.EIDOS_CLUSTER || 'devnet') !== 'local') throw new Error('run with EIDOS_CLUSTER=local');
const STEPS = ['observe', 'evolve', 'verify', 'propose-before-send', 'propose-after-send', 'timelock', 'activate-after-send', 'publish'];
const conn = connection();
const dep = deployment();
const env = { ...process.env, EIDOS_CLUSTER: 'local', EIDOS_OFFLINE: '1', EIDOS_NO_DEPLOY: '1', EIDOS_MIRROR: '0' };
const run = (extra) => spawnSync(process.execPath, [join(ROOT, 'loop', 'run.mjs'), '--once'], { cwd: ROOT, env: { ...env, ...extra }, encoding: 'utf8', maxBuffer: 64 << 20 });
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };

for (const step of (process.argv[2] ? [process.argv[2]] : STEPS)) {
  const before = await readPool(conn, dep.poolKey);
  const crashed = run({ EIDOS_CRASH_AT: step });
  check(crashed.status === 86, `killed at ${step}`);
  const resumed = run({});
  const after = await readPool(conn, dep.poolKey);
  const state = JSON.parse(readFileSync(join(DATA, 'loop-state.local.json'), 'utf8'));
  const gen = before.generation + 1;
  const recPath = join(siteData(), 'gens', `${certName(gen)}.json`);
  const rec = existsSync(recPath) ? JSON.parse(readFileSync(recPath, 'utf8')) : null;
  check(resumed.status === 0 && after.generation === gen && !after.pending && !state.inflight && rec?.cert?.hash === after.cert && rec?.genome === after.genomeHex,
    `  restart finished generation ${gen} once: on chain ${after.generation}, pending ${Boolean(after.pending)}, record ${rec ? 'matches' : 'missing'}`);
  if (resumed.status !== 0) console.log(resumed.stdout.split('\n').slice(-6).join('\n'));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
