// One-line JSON status of our keys and program on a cluster, for the service scripts.
//   node loop/status.mjs   ->  {"cluster":"devnet","authoritySol":0,"programDeployed":false,"deployment":false}
import { PublicKey } from '@solana/web3.js';
import { connection, keypair, deployment, cluster } from './lib/chain.mjs';
import { PROGRAM_ID } from '../client/eidos.mjs';

const conn = connection();
const [lamports, prog] = await Promise.all([
  conn.getBalance(keypair('authority').publicKey, 'confirmed'),
  conn.getAccountInfo(new PublicKey(PROGRAM_ID), 'confirmed'),
]);
console.log(JSON.stringify({ cluster: cluster(), authoritySol: lamports / 1e9, programDeployed: !!prog?.executable, deployment: !!deployment() }));
