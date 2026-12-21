// The loop's one-time key chain for quantum-safe governance (loop/lib/wots-chain.mjs).
//   node tools/wots-key.mjs --status         the pool's key account, and whether this machine's chain matches
//   node tools/wots-key.mjs --keygen         make the master secret (never replaces one); prints key 0's hash only
//   node tools/wots-key.mjs --init           PqInit: commit key 0's hash on the pool (the genome authority signs)
// The cluster comes from EIDOS_CLUSTER, as for the loop. The secret is never printed.
import { connection, keypair, send, deployment } from '../loop/lib/chain.mjs';
import { cluster } from '../loop/lib/net.mjs';
import { keygen, loadMaster, masterPath, readPq, initIx } from '../loop/lib/wots-chain.mjs';
import * as W from '../loop/lib/wots.mjs';

const c = cluster();
const arg = process.argv[2];
const hex = (b) => Buffer.from(b).toString('hex');
if (arg === '--keygen') {
  console.log(`[${c}] key 0 hash ${keygen(c)} (master secret written to ${masterPath(c)})`);
  process.exit(0);
}
const conn = connection();
const dep = deployment();
const pq = await readPq(conn, dep.poolKey, dep.programIdKey);
const master = loadMaster(c);
if (arg === '--init') {
  if (pq) { console.log(`[${c}] the pool already has a key account (uses ${pq.uses}); PqInit runs once`); process.exit(1); }
  if (!master) { console.log(`[${c}] no key chain at ${masterPath(c)}: run --keygen first`); process.exit(1); }
  const auth = keypair('authority'); // on mainnet, the loop's own key
  const tx = await send(conn, [initIx({ authority: auth.publicKey, pool: dep.poolKey, programId: dep.programIdKey, master })], [auth]);
  console.log(`[${c}] PqInit ${tx}: key 0 hash ${hex(W.keyAt(master, 0).key)} committed`);
  process.exit(0);
}
if (!pq) console.log(`[${c}] pool ${dep.pool}: no key account yet: proposals cannot land until --init runs`);
else {
  const mine = master && hex(W.keyAt(master, pq.uses).key) === pq.key;
  console.log(`[${c}] pool ${dep.pool}: one-time key ${pq.uses} in use, hash ${pq.key}; this machine's chain ${master ? (mine ? 'matches' : 'DOES NOT match') : 'is missing'}`);
}
