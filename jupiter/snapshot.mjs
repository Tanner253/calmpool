// Re-snapshot the parity fixtures from mainnet in one getMultipleAccounts call (one slot for every
// account), in the format jupiter-amm-test-kit reads (bincode solana Account), plus pool-snapshot.json
// for vectors.mjs. For when the kit's own REFRESH=1 cannot reach the RPC (WSL without DNS).
//   node jupiter/snapshot.mjs            (RPC from keys/rpc.mainnet.txt, never printed)
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rec = JSON.parse(readFileSync(join(ROOT, 'data', 'deployment.mainnet.json'), 'utf8'));
const rpc = readFileSync(join(ROOT, 'keys', 'rpc.mainnet.txt'), 'utf8').split(/\r?\n/)[0].trim();
const keys = [rec.pool, rec.mintA, rec.mintB, rec.vaultA, rec.vaultB,
  'SysvarC1ock11111111111111111111111111111111', 'SysvarLastRestartS1ot1111111111111111111111', 'SysvarStakeHistory1111111111111111111111111'];
const j = await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [keys, { encoding: 'base64', commitment: 'finalized' }] }) })).json();
if (j.error) throw new Error(`getMultipleAccounts: ${j.error.message}`);
const slot = j.result.context.slot;
const dir = join(ROOT, 'jupiter', 'tests', 'fixtures', 'accounts', rec.pool);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
j.result.value.forEach((a, i) => {
  if (!a) throw new Error(`${keys[i]} missing`);
  const data = Buffer.from(a.data[0], 'base64');
  const b = Buffer.alloc(8 + 8 + data.length + 32 + 1 + 8);
  let o = 0;
  b.writeBigUInt64LE(BigInt(a.lamports), o); o += 8;
  b.writeBigUInt64LE(BigInt(data.length), o); o += 8;
  data.copy(b, o); o += data.length;
  new PublicKey(a.owner).toBuffer().copy(b, o); o += 32;
  b[o] = a.executable ? 1 : 0; o += 1;
  b.writeBigUInt64LE(BigInt(a.rentEpoch ?? 0) & 0xffffffffffffffffn, o);
  writeFileSync(join(dir, `${keys[i]}.bin`), b);
});
const pool = j.result.value[0];
writeFileSync(join(ROOT, 'jupiter', 'tests', 'pool-snapshot.json'), JSON.stringify({ pool: rec.pool, slot, owner: pool.owner, data: pool.data[0] }, null, 1) + '\n');
console.log(`snapshot of ${keys.length} accounts at slot ${slot} into jupiter/tests/fixtures/accounts/${rec.pool}/ and jupiter/tests/pool-snapshot.json`);
