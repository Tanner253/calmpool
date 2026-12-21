// The on-chain program's executable hash, computed as `solana-verify get-program-hash` does:
// SHA-256 of the ProgramData account's bytes after its 45-byte header, trailing zero bytes trimmed.
//   node tools/program-hash.mjs [programId] [rpc]     (rpc: the network in site/data/deployment.json)
// Compare it with the hash tools/build-program.sh prints for a build from the source archive.
import { createHash } from 'node:crypto';
import { Connection, PublicKey } from '@solana/web3.js';

const program = new PublicKey(process.argv[2] || 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw');
import { readFileSync, existsSync } from 'node:fs';
const DEPF = new URL('../site/data/deployment.json', import.meta.url);
const net = existsSync(DEPF) ? JSON.parse(readFileSync(DEPF, 'utf8')).cluster : 'devnet';
const conn = new Connection(process.argv[3] || (net === 'mainnet' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com'), 'confirmed');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const [pd] = PublicKey.findProgramAddressSync([program.toBytes()], LOADER);
const info = await conn.getAccountInfo(pd);
if (!info) throw new Error('no program data account');
let bytes = info.data.subarray(45);
let end = bytes.length;
while (end > 0 && bytes[end - 1] === 0) end--;
const auth = info.data[12] === 1 ? new PublicKey(info.data.subarray(13, 45)).toBase58() : 'none (immutable)';
console.log(JSON.stringify({ program: program.toBase58(), programData: pd.toBase58(), deployedSlot: Number(info.data.readBigUInt64LE(4)), upgradeAuthority: auth, executableHash: createHash('sha256').update(bytes.subarray(0, end)).digest('hex') }, null, 1));
