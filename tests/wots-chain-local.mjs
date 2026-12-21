// The loop's one-time key chain against a local validator (after tools/wots-key.mjs --keygen --init):
// two proposals in a row, then a key that signed a message that never landed, which the chain must
// spend (land and cancel) before it signs anything new. EIDOS_CLUSTER=local CALM_WOTS_KEY=<scratch file>
import { readFileSync, writeFileSync } from 'node:fs';
import { connection, keypair, send, deployment, readPool } from '../loop/lib/chain.mjs';
import { propose, readPq, masterPath, loadMaster } from '../loop/lib/wots-chain.mjs';
import { cancelIx } from '../client/eidos.mjs';
import { encode } from '../client/math.mjs';
import * as W from '../loop/lib/wots.mjs';

if (process.env.EIDOS_CLUSTER !== 'local' || !process.env.CALM_WOTS_KEY) throw new Error('local only, with CALM_WOTS_KEY set to a scratch file');
const conn = connection(), dep = deployment(), auth = keypair('authority');
const G = (f) => encode({ rebate: 0, feeMin: f, feeMax: f, halfLife: 150, vol: [0, 1, 2, 3].map((x) => ({ x, y: f })), drift: [0, 1, 2, 3].map((x) => ({ x, y: 0 })) });
const ctx = { pool: dep.poolKey, programId: dep.programId, authority: auth.publicKey, send: (ixs) => send(conn, ixs, [auth]), log: (m) => console.log('   log:', m) };
let fail = 0;
const check = (ok, what) => { if (!ok) fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
const gen = async () => (await readPool(conn, dep.poolKey)).generation + 1;

for (const f of [3000, 3100]) {
  const before = await readPq(conn, dep.poolKey, dep.programIdKey);
  await propose(conn, { ...ctx, genome: G(f), cert: Buffer.alloc(32, f & 255), gen: await gen() });
  const after = await readPq(conn, dep.poolKey, dep.programIdKey);
  const st = await readPool(conn, dep.poolKey);
  check(after.uses === before.uses + 1 && Buffer.from(st.pending.genomeHex, 'hex').equals(Buffer.from(G(f))), `proposal through the chain: key ${before.uses} -> ${after.uses}, pending genome set`);
  await send(conn, [cancelIx({ authority: auth.publicKey, pool: dep.poolKey })], [auth]);
}
// a retry of the same message reuses the record (no second message under one key)
// now: key k signs a message (recorded) that never lands; a different proposal must first spend it
const { uses: k } = await readPq(conn, dep.poolKey, dep.programIdKey);
const usedFile = masterPath().replace(/\.json$/, '') + '.used.json';
const used = JSON.parse(readFileSync(usedFile, 'utf8'));
const master = loadMaster();
const g = await gen(), strayGenome = G(3200), strayCert = Buffer.alloc(32, 0xab);
const m = W.proposalMessage({ programId: dep.programIdKey.toBytes(), pool: dep.poolKey.toBytes(), gen: g, genome: strayGenome, cert: strayCert, nextKey: W.keyAt(master, k + 1).key });
used[k] = { msg: Buffer.from(m).toString('hex'), gen: g, genome: Buffer.from(strayGenome).toString('hex'), cert: strayCert.toString('hex'), at: 'test' };
writeFileSync(usedFile, JSON.stringify(used));
await propose(conn, { ...ctx, genome: G(3300), cert: Buffer.alloc(32, 0x33), gen: g });
const end = await readPq(conn, dep.poolKey, dep.programIdKey);
const st = await readPool(conn, dep.poolKey);
check(end.uses === k + 2, `the stray signature of key ${k} was landed and cancelled, then key ${k + 1} signed the new proposal`);
check(Buffer.from(st.pending.genomeHex, 'hex').equals(Buffer.from(G(3300))), 'the pending genome is the new one, not the stray one');
const rec = JSON.parse(readFileSync(usedFile, 'utf8'));
check(rec[k].msg === Buffer.from(m).toString('hex') && Object.keys(rec).length === k + 2, 'each key in the record signed exactly one message');
await send(conn, [cancelIx({ authority: auth.publicKey, pool: dep.poolKey })], [auth]);
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
