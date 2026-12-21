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
import { STAKE_PROGRAM_ID, ATA_PROGRAM_ID, POSITION_SIZE, stakeIx, claimIx, unstakeIx, ataOf } from '../client/stake.mjs';
import { startDiscovery, walletsFor, onWalletsChanged } from '../site-src/standard.mjs';

if (!globalThis.Buffer) globalThis.Buffer = Buffer;

export const CHAIN = 'solana:devnet';
export const RPC = '/api/rpc-devnet'; // the site's own devnet relay (the page may talk only to its own origin)
const COMPUTE = ComputeBudgetProgram.programId;
const CU = 200_000; // well over what one stake, claim or unstake uses; simulation reports the real figure
const MAX_U64 = (1n << 64n) - 1n;
const coded = (code, message) => Object.assign(new Error(message), { code });

// DataView.setBigUint64 wraps on overflow. Validate before deriving the PDA
// or serializing an amount so the amount reviewed is always the amount sent.
function unsigned64(value, label) {
  if (typeof value !== 'bigint' && !Number.isSafeInteger(value) &&
      !(typeof value === 'string' && /^\d{1,20}$/.test(value))) {
    throw coded('invalid-integer', label + ' must be a whole number in base units.');
  }
  const n = BigInt(value);
  if (n < 0n || n > MAX_U64) throw coded('invalid-integer', label + ' is outside the supported range.');
  return n;
}

function key(value, label) {
  try {
    if (!(typeof value === 'string' || value instanceof Uint8Array || value instanceof PublicKey)) throw new Error();
    if (value instanceof Uint8Array && value.length !== 32) throw new Error();
    const k = new PublicKey(value);
    if (typeof value === 'string' && k.toBase58() !== value) throw new Error();
    return k;
  } catch { throw coded('invalid-address', 'Refused to sign: invalid ' + label + ' address'); }
}

startDiscovery();
export { onWalletsChanged };
export const signers = () => walletsFor(CHAIN);

/** The only token account debited by a stake. Use for the available balance and max. */
export function stakeAccount(address, rec) {
  return ataOf(key(address, 'wallet'), key(rec?.mint, 'mint'), key(rec?.tokenProgram, 'token program')).toBase58();
}

/** A Wallet Standard wallet, connected from a click. */
export async function connect(w) {
  const feature = w?.features?.['solana:signTransaction'];
  if (typeof w?.features?.['standard:connect']?.connect !== 'function' || typeof feature?.signTransaction !== 'function') {
    throw coded('unsupported-wallet', 'choose a wallet that supports signing solana transactions.');
  }
  if (!Array.isArray(w.chains) || !w.chains.includes(CHAIN)) throw coded('wrong-network', 'switch the wallet to devnet and reconnect.');
  const res = await w.features['standard:connect'].connect();
  const accounts = res?.accounts ?? w.accounts;
  if (!Array.isArray(accounts) || !accounts.length) throw coded('no-account', 'the wallet did not share an account.');
  const account = accounts.find((a) => Array.isArray(a?.chains) && a.chains.includes(CHAIN));
  if (!account) throw coded('wrong-network', 'the wallet did not share a devnet account. switch to devnet and reconnect.');
  const owner = key(account.address ?? account.publicKey, 'wallet');
  if (account.publicKey != null && !owner.equals(key(account.publicKey, 'wallet'))) throw coded('invalid-address', 'the wallet address does not match its public key.');
  return {
    name: w.name,
    address: owner.toBase58(),
    async sign(tx) {
      if (!tx.feePayer?.equals(owner) || !account.chains.includes(CHAIN)) throw coded('wallet-changed', 'reconnect the devnet wallet and review this action again.');
      const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const [out] = await feature.signTransaction({ account, transaction: new Uint8Array(bytes), chain: CHAIN }) || [];
      if (!out?.signedTransaction?.length) throw coded('not-signed', 'the wallet returned no signed transaction. nothing was sent.');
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
export function friendly(e) {
  if (e?.code && typeof e.code === 'string') return e;
  const msg = String(e?.message || e);
  if (/insufficient (funds|lamports)|Attempt to debit an account but found no record of a prior credit/i.test(msg) &&
      !/Program (?:TokenzQ|Tokenkeg)[\w]+ failed/i.test(msg)) {
    return coded('not-enough-sol', 'this wallet needs devnet sol for fees or account rent.');
  }
  const custom = msg.match(/"Custom":(\d+)/) || msg.match(/custom program error: 0x([0-9a-f]+)/i);
  if (custom) {
    const n = custom[0].includes('0x') ? parseInt(custom[1], 16) : Number(custom[1]);
    if (ERRORS[n]) return coded(`program-${n}`, ERRORS[n]);
    if (n === 1) return coded('not-enough-tokens', 'this wallet does not hold that much test $calm.');
  }
  if (/User rejected|rejected by user|rejected the request|declined|cancel/i.test(msg)) return coded('declined', 'you declined in the wallet. nothing was signed.');
  if (/Blockhash not found/i.test(msg)) return coded('wrong-network', 'the wallet signed for another network. switch it to devnet and try again.');
  if (/^Refused/.test(msg)) return coded('refused', msg.toLowerCase());
  return coded('other', msg.split('\n')[0].slice(0, 240).toLowerCase());
}

const ataIdempotent = (owner, mint, tokenProgram) => new TransactionInstruction({
  programId: ATA_PROGRAM_ID,
  keys: [
    { pubkey: owner, isSigner: true, isWritable: true }, { pubkey: ataOf(owner, mint, tokenProgram), isSigner: false, isWritable: true },
    // Owner is also the payer. A legacy message stores privileges per
    // address, so both occurrences return as writable signers from a wallet.
    { pubkey: owner, isSigner: true, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: tokenProgram, isSigner: false, isWritable: false },
  ],
  data: Buffer.from([1]),
});

/** The instructions for one action, derived here from the deployment record and the action alone. */
export function instructions(act, rec) {
  if (!['stake', 'claim', 'unstake'].includes(act?.kind)) throw new Error('Refused to sign: unknown action');
  if (rec?.cluster != null && rec.cluster !== 'devnet') throw coded('wrong-network', 'this preview is for devnet only.');
  const owner = key(act.owner, 'wallet'), mint = key(rec?.mint, 'mint'), tokenProgram = key(rec?.tokenProgram, 'token program');
  const programId = key(rec?.program, 'staking program');
  if (!programId.equals(STAKE_PROGRAM_ID)) throw new Error('Refused to sign: not the calm-stake program');
  const id = unsigned64(act.id, 'position id');
  const out = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU })];
  if (act.kind === 'stake') {
    const amount = unsigned64(act.amount, 'amount');
    if (amount <= 0n) throw coded('program-6000', ERRORS[6000]);
    if (![0, 1, 2].includes(act.tier)) throw coded('program-6001', ERRORS[6001]);
    out.push(stakeIx({ owner, mint, tokenProgram, amount, tier: act.tier, id, programId }));
  } else if (act.kind === 'claim') out.push(claimIx({ owner, id, programId }));
  else if (act.kind === 'unstake') out.push(ataIdempotent(owner, mint, tokenProgram), unstakeIx({ owner, id, mint, tokenProgram, programId }));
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
  const tx = new Transaction();
  tx.add(...instructions(act, rec));
  const conn = new Connection(new URL(RPC, location.origin).href, 'confirmed');
  tx.feePayer = new PublicKey(act.owner);
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = latest.blockhash;
  check(tx, act, rec);
  let sim;
  try {
    sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  } catch (e) { throw friendly(e); }
  if (sim.value.err) throw friendly(new Error(`simulation failed: ${JSON.stringify(sim.value.err)}\n${(sim.value.logs || []).join('\n')}`));
  const rent = act.kind === 'stake' ? await conn.getMinimumBalanceForRentExemption(POSITION_SIZE, 'confirmed') : 0;
  return { tx, latest, act, rent, units: sim.value.unitsConsumed ?? null, message: Buffer.from(tx.serializeMessage()) };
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
  try {
    if (!prepared?.tx || !prepared.act || !prepared.message || !prepared.latest) throw coded('review-required', 'review this action again before signing.');
    if (typeof wallet?.sign !== 'function' || !key(wallet.address, 'wallet').equals(key(prepared.act.owner, 'wallet'))) {
      throw coded('wallet-changed', 'the wallet changed. reconnect and review this action again.');
    }
    check(prepared.tx, prepared.act, rec);
    if (!Buffer.from(prepared.tx.serializeMessage()).equals(prepared.message)) throw coded('review-required', 'the transaction changed. review this action again.');
    const signed = await wallet.sign(prepared.tx);
    if (!Buffer.from(signed.serializeMessage()).equals(prepared.message)) throw new Error('Refused to send: the wallet changed the transaction. nothing was sent.');
    check(signed, prepared.act, rec);
    if (!signed.verifySignatures()) throw new Error('Refused to send: the signature does not verify. nothing was sent.');
    const conn = new Connection(new URL(RPC, location.origin).href, 'confirmed');
    const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
    onSent?.(sig);
    await confirm(conn, sig, prepared.latest.lastValidBlockHeight);
    return sig;
  } catch (e) { throw friendly(e); }
}
