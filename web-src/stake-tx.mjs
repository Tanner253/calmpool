// calm-stake, the transaction half (devnet preview): connect a wallet, build one stake, claim or unstake,
// check it, simulate it, and only then ask the wallet to sign. What it asks of a wallet, and nothing else:
//   - connect, only from a click on that wallet's button
//   - signTransaction on one transaction at a time, on solana:devnet, after a plain-words confirm step
// Every transaction is built here from client/stake.mjs (the program's instruction layouts, byte for
// byte) and checked against a strict list before the wallet sees it: a compute-unit limit, the stake
// program's stake, claim or unstake with exactly the accounts this page derived, and, for unstake only,
// an idempotent create of your own $calm account. The wallet's answer must carry the same message
// byte for byte, or nothing is sent. Funding is not offered here.
import { Buffer } from 'buffer';
import { Connection, PublicKey, Transaction, ComputeBudgetProgram, TransactionInstruction, VersionedTransaction, SystemProgram } from '@solana/web3.js';
import { STAKE_PROGRAM_ID, ATA_PROGRAM_ID, stakeIx, claimIx, unstakeIx, ataOf } from '../client/stake.mjs';
import { startDiscovery, walletsFor, onWalletsChanged } from '../site-src/standard.mjs';

if (!globalThis.Buffer) globalThis.Buffer = Buffer;

export const CHAIN = 'solana:devnet';
export const RPC = '/api/rpc-devnet'; // the site's own devnet relay (the page may talk only to its own origin)
const COMPUTE = ComputeBudgetProgram.programId;
const CU = 200_000; // well over what one stake, claim or unstake uses; simulation reports the real figure

startDiscovery();
export { onWalletsChanged };
export const signers = () => walletsFor(CHAIN);

/** A Wallet Standard wallet, connected from a click. */
export async function connect(w) {
  const res = await w.features['standard:connect'].connect();
  const accounts = res?.accounts || w.accounts || [];
  const account = accounts.find((a) => (a.chains || [CHAIN]).includes(CHAIN)) || accounts[0];
  if (!account) throw new Error(`${w.name} did not share an account.`);
  const feature = w.features['solana:signTransaction'];
  return {
    name: w.name,
    address: new PublicKey(account.address ?? account.publicKey).toBase58(),
    async sign(tx) {
      const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const [out] = await feature.signTransaction({ account, transaction: new Uint8Array(bytes), chain: CHAIN });
      return Transaction.from(Buffer.from(out.signedTransaction));
    },
    async disconnect() { try { await w.features['standard:disconnect']?.disconnect?.(); } catch { /* the wallet forgets on its own */ } },
  };
}

// the program's errors (Anchor numbers them from 6000 in the order the program declares them), in plain words
const ERRORS = {
  6000: 'the amount must be more than zero.',
  6001: 'that lock length is not one of the three.',
  6002: 'nothing is staked yet, so there is no one to share rewards with.',
  6003: 'this position is still locked. it can be unstaked after its unlock time.',
  6004: 'the numbers ran out of range. try a smaller amount.',
  6005: 'a token account in this transaction is not this staking pool\u2019s. reload the page and try again.',
};
const coded = (code, message) => Object.assign(new Error(message), { code });
export function friendly(e) {
  if (e?.code && typeof e.code === 'string') return e;
  const msg = String(e?.message || e);
  const custom = msg.match(/"Custom":(\d+)/) || msg.match(/custom program error: 0x([0-9a-f]+)/i);
  if (custom) {
    const n = custom[0].includes('0x') ? parseInt(custom[1], 16) : Number(custom[1]);
    if (ERRORS[n]) return coded(`program-${n}`, ERRORS[n]);
    if (n === 1) return coded('not-enough-tokens', 'this wallet does not hold that much test $calm.');
  }
  if (/insufficient (funds|lamports)|Attempt to debit an account but found no record of a prior credit/i.test(msg)) return coded('not-enough-sol', 'this wallet needs a little devnet sol for the fee and the position\u2019s rent.');
  if (/User rejected|rejected the request|declined|cancel/i.test(msg)) return coded('declined', 'you declined in the wallet. nothing was signed.');
  if (/Blockhash not found/i.test(msg)) return coded('wrong-network', 'the wallet signed for another network. switch it to devnet and try again.');
  if (/^Refused/.test(msg)) return coded('refused', msg.toLowerCase());
  return coded('other', msg.split('\n')[0].slice(0, 240).toLowerCase());
}

const ataIdempotent = (owner, mint, tokenProgram) => new TransactionInstruction({
  programId: ATA_PROGRAM_ID,
  keys: [
    { pubkey: owner, isSigner: true, isWritable: true }, { pubkey: ataOf(owner, mint, tokenProgram), isSigner: false, isWritable: true },
    { pubkey: owner, isSigner: false, isWritable: false }, { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: tokenProgram, isSigner: false, isWritable: false },
  ],
  data: Buffer.from([1]),
});

/** The instructions for one action, derived here from the deployment record and the action alone. */
export function instructions(act, rec) {
  const owner = new PublicKey(act.owner), mint = new PublicKey(rec.mint), tokenProgram = new PublicKey(rec.tokenProgram);
  const programId = new PublicKey(rec.program);
  if (!programId.equals(STAKE_PROGRAM_ID)) throw new Error('Refused to sign: not the calm-stake program');
  const id = BigInt(act.id);
  const out = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU })];
  if (act.kind === 'stake') {
    const amount = BigInt(act.amount);
    if (amount <= 0n) throw coded('program-6000', ERRORS[6000]);
    if (![0, 1, 2].includes(act.tier)) throw coded('program-6001', ERRORS[6001]);
    out.push(stakeIx({ owner, mint, tokenProgram, amount, tier: act.tier, id, programId }));
  } else if (act.kind === 'claim') out.push(claimIx({ owner, id, programId }));
  else if (act.kind === 'unstake') out.push(ataIdempotent(owner, mint, tokenProgram), unstakeIx({ owner, id, mint, tokenProgram, programId }));
  else throw new Error('Refused to sign: unknown action');
  return out;
}

const same = (a, b) => a.programId.equals(b.programId) && Buffer.from(a.data).equals(Buffer.from(b.data)) && a.keys.length === b.keys.length
  && a.keys.every((k, i) => k.pubkey.equals(b.keys[i].pubkey) && k.isSigner === b.keys[i].isSigner && k.isWritable === b.keys[i].isWritable);

/** The strict list: these instructions and no others, the owner as the only signer and fee payer. */
export function check(tx, act, rec) {
  const want = instructions(act, rec);
  const owner = new PublicKey(act.owner);
  if (!tx.feePayer?.equals(owner)) throw new Error('Refused to sign: the fee payer is not your wallet');
  if (tx.instructions.length !== want.length) throw new Error('Refused to sign: unexpected instructions');
  tx.instructions.forEach((ix, i) => {
    if (![COMPUTE, ATA_PROGRAM_ID, STAKE_PROGRAM_ID].some((p) => p.equals(ix.programId))) throw new Error('Refused to sign: a program outside calm-stake');
    if (!same(ix, want[i])) throw new Error('Refused to sign: an instruction does not match this action');
  });
  const msg = tx.compileMessage();
  if (msg.header.numRequiredSignatures !== 1 || !msg.accountKeys[0].equals(owner)) throw new Error('Refused to sign: a second signer');
  return true;
}

/** Build, check and simulate. Nothing is signed here. */
export async function prepare(act, rec) {
  const conn = new Connection(new URL(RPC, location.origin).href, 'confirmed');
  const tx = new Transaction();
  tx.add(...instructions(act, rec));
  tx.feePayer = new PublicKey(act.owner);
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = latest.blockhash;
  check(tx, act, rec);
  let sim;
  try {
    sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  } catch (e) { throw friendly(e); }
  if (sim.value.err) throw friendly(new Error(`simulation failed: ${JSON.stringify(sim.value.err)}\n${(sim.value.logs || []).join('\n')}`));
  // what the action does to your sol, rent included, from the simulation's own account balances
  return { tx, latest, act, units: sim.value.unitsConsumed ?? null, message: Buffer.from(tx.serializeMessage()) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function confirm(conn, sig, lastValidBlockHeight) {
  const until = Date.now() + 120_000;
  for (let i = 0; Date.now() < until; i++) {
    const { value: [st] } = await conn.getSignatureStatuses([sig]);
    if (st?.err) throw friendly(new Error(`transaction failed: ${JSON.stringify(st.err)}`));
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
    if (!st && i % 4 === 3 && (await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) throw coded('expired', 'the transaction expired before it landed, so nothing changed. try again.');
    await sleep(i < 10 ? 800 : 1500);
  }
  throw coded('slow', `no confirmation after two minutes. check it on the explorer before trying again: ${sig}`);
}

/** The wallet signs the prepared transaction; its answer must be the same message, signed by you. */
export async function signAndSend(wallet, prepared, rec, onSent) {
  const conn = new Connection(new URL(RPC, location.origin).href, 'confirmed');
  try {
    const signed = await wallet.sign(prepared.tx);
    if (!Buffer.from(signed.serializeMessage()).equals(prepared.message)) throw new Error('Refused to send: the wallet changed the transaction. nothing was sent.');
    check(signed, prepared.act, rec);
    if (!signed.verifySignatures()) throw new Error('Refused to send: the signature does not verify. nothing was sent.');
    const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
    onSent?.(sig);
    await confirm(conn, sig, prepared.latest.lastValidBlockHeight);
    return sig;
  } catch (e) { throw friendly(e); }
}
