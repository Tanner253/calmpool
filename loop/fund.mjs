// Move devnet SOL from the treasury to one of our other devnet keys (faucet, mirror or authority).
//   node loop/fund.mjs faucet 1
import { SystemProgram } from '@solana/web3.js';
import { connection, keypair, send, cluster, treasury } from './lib/chain.mjs';

const [name, sol] = process.argv.slice(2);
if (!['faucet', 'mirror', 'authority'].includes(name) || !(Number(sol) > 0)) throw new Error('usage: node loop/fund.mjs faucet|mirror|authority <sol>');
if (cluster() === 'mainnet') throw new Error('fund.mjs moves throwaway test SOL: it does not run on mainnet');
const conn = connection();
const payer = treasury(), to = keypair(name);
const have = await conn.getBalance(to.publicKey);
const want = Math.round(Number(sol) * 1e9);
if (have >= want) console.log(`[${cluster()}] ${name} already has ${have / 1e9} SOL`);
else {
  const tx = await send(conn, [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to.publicKey, lamports: want - have })], [payer]);
  console.log(`[${cluster()}] ${name} funded to ${sol} SOL: ${tx}`);
}
