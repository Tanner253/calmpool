// Devnet proof-of-work faucet claimer (devnet only).
// Program PoWSNH2hEZogtCg1Zgm51FnkmJperzYDgPK4fvs8taL (jarry-xiao's devnet-pow): each "spec" pays a
// fixed reward to anyone who signs with a key whose base58 address starts with `difficulty` 'A's.
// We grind such keys in JavaScript, so only easy specs (difficulty <= 3) are worth trying here.
//   node loop/pow.mjs            list funded specs
//   node loop/pow.mjs claim 0.1  claim up to 0.1 SOL into the treasury
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { connection, send, cluster, treasury } from './lib/chain.mjs';

const POW = new PublicKey('PoWSNH2hEZogtCg1Zgm51FnkmJperzYDgPK4fvs8taL');
const DISC = createHash('sha256').update('global:airdrop').digest().subarray(0, 8);
const MAX_DIFFICULTY = 3;

export async function specs(conn) {
  const accs = await conn.getProgramAccounts(POW, { filters: [{ dataSize: 17 }] });
  const out = [];
  for (const { pubkey, account } of accs) {
    const difficulty = account.data[8];
    const amount = Number(account.data.readBigUInt64LE(9));
    const [source] = PublicKey.findProgramAddressSync([Buffer.from('source'), pubkey.toBuffer()], POW);
    out.push({ spec: pubkey, difficulty, amount, source, balance: await conn.getBalance(source) });
  }
  return out.filter((s) => s.balance >= s.amount + 890_880 && s.amount >= 1_000_000).sort((a, b) => b.amount / 58 ** b.difficulty - a.amount / 58 ** a.difficulty);
}

function grind(difficulty) {
  const want = 'A'.repeat(difficulty);
  for (;;) {
    const k = Keypair.generate();
    if (k.publicKey.toBase58().startsWith(want)) return k;
  }
}

/** Claim from easy specs until `targetSol` arrives or nothing easy is left. Returns lamports received. */
export async function claim(conn, targetSol, log = console.log) {
  if (cluster() !== 'devnet') throw new Error('the PoW faucet is devnet only');
  const payer = treasury();
  let got = 0;
  const easy = (await specs(conn)).filter((s) => s.difficulty <= MAX_DIFFICULTY);
  if (!easy.length) { log('pow: no funded faucet easy enough to mine in JavaScript'); return 0; }
  for (const s of easy) {
    while (got < targetSol * 1e9 && (await conn.getBalance(s.source)) >= s.amount + 890_880) {
      const signer = grind(s.difficulty);
      const [receipt] = PublicKey.findProgramAddressSync([Buffer.from('receipt'), signer.publicKey.toBuffer(), Buffer.from([s.difficulty])], POW);
      const ix = new TransactionInstruction({
        programId: POW,
        keys: [
          { pubkey: payer.publicKey, isSigner: true, isWritable: true },
          { pubkey: signer.publicKey, isSigner: true, isWritable: false },
          { pubkey: receipt, isSigner: false, isWritable: true },
          { pubkey: s.spec, isSigner: false, isWritable: false },
          { pubkey: s.source, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: DISC,
      });
      await send(conn, [ix], [payer, signer], { cu: 60_000 });
      got += s.amount;
      log(`pow: claimed ${s.amount / 1e9} SOL (difficulty ${s.difficulty})`);
    }
    if (got >= targetSol * 1e9) break;
  }
  return got;
}

if (process.argv[1]?.endsWith('pow.mjs')) {
  const conn = connection();
  if (process.argv[2] === 'claim') console.log('received', (await claim(conn, Number(process.argv[3] || 0.1))) / 1e9, 'SOL');
  else console.log((await specs(conn)).map((s) => ({ difficulty: s.difficulty, reward: s.amount / 1e9, left: s.balance / 1e9 })));
}
