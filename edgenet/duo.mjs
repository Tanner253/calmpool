// A sponsored swap on Edgenet (test cluster, NOT MAINNET): two ML-DSA-44 signatures in one v2 transaction.
// The user's key is new, holds TEST coins and zero SOL, and signs the swap. The main test key signs as
// the fee payer and pays the account rent. The user's key lives in memory only.   node duo.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTransactionDecoder, address } from '@solana/kit';
import { swapIx, ataAddress, createAtaIdempotent, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../client/eidos.mjs';
import { rpc, RESULTS, LABEL, GENESIS, state, mldsa, mldsaThrowaway, kitIx, sendV2 } from './lib.mjs';

if (await rpc.getGenesisHash().send() !== GENESIS) throw new Error('not Edgenet');
const PublicKey = TOKEN_PROGRAM_ID.constructor;
const TransactionInstruction = createAtaIdempotent(TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID).constructor;
const s = state(), programId = new PublicKey(s.programId), mintA = new PublicKey(s.mint), mintB = new PublicKey('9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP');
const progA = TOKEN_PROGRAM_ID, progB = TOKEN_2022_PROGRAM_ID;
const { signer: sponsor } = await mldsa();
const payer = new PublicKey(sponsor.address), AMOUNT = 500_000_000_000n; // 500k TEST
const sol = async (a) => Number((await rpc.getBalance(address(a), { commitment: 'confirmed' }).send()).value);
const decoder = getTransactionDecoder();
const rows = [];
for (let run = 1; run <= 3; run++) {
  const user = await mldsaThrowaway(), me = new PublicKey(user.address);
  const ataA = ataAddress(me, mintA, progA), ataB = ataAddress(me, mintB, progB);
  const give = new TransactionInstruction({ programId: progA, keys: [{ pubkey: ataAddress(payer, mintA, progA), isSigner: false, isWritable: true }, { pubkey: ataA, isSigner: false, isWritable: true }, { pubkey: payer, isSigner: true, isWritable: false }], data: Buffer.concat([Buffer.from([3]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(AMOUNT); return b; })()]) });
  const fund = await sendV2({ name: `duo-fund-${run}`, purpose: 'Give the new key 500k TEST and no SOL', ixs: [kitIx(createAtaIdempotent(payer, me, mintA, progA), sponsor), kitIx(give, sponsor)], signer: sponsor, cuLimit: 100_000 });
  if (fund.err) throw new Error(fund.err);
  const before = await sol(user.address);
  const close = new TransactionInstruction({ programId: progB, keys: [{ pubkey: ataB, isSigner: false, isWritable: true }, { pubkey: me, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
  const r = await sendV2({ name: `duo-swap-${run}`, purpose: 'Sponsored swap TEST to SOL: the user signs the swap, the sponsor pays; two ML-DSA-44 signatures', signer: sponsor, cuLimit: 200_000,
    ixs: [kitIx(createAtaIdempotent(payer, me, mintB, progB), sponsor), kitIx(swapIx({ user: me, mintA, mintB, dir: 'a2b', amountIn: AMOUNT, minOut: 1n, programId, progA, progB }), user), kitIx(close, user)] });
  const raw = r.tx?.transaction?.[0], schemes = raw ? Object.entries(decoder.decode(Buffer.from(raw, 'base64')).signatures).map(([a, sig]) => ({ who: a === sponsor.address ? 'sponsor' : a === user.address ? 'user' : a, scheme: { 0: 'Ed25519', 1: 'ML-DSA-44' }[sig?.[0]] ?? null, bytes: sig?.length ?? 0 })) : null;
  const row = { run, id: r.id, landed: r.landed, err: r.err, size: r.size, cap: 8192, cu: r.tx ? Number(r.tx.meta.computeUnitsConsumed) : null, fee: r.tx ? Number(r.tx.meta.fee) : null, confirmMs: r.ms, schemes, userSolBefore: before, userSolAfter: r.landed ? await sol(user.address) : null, swapLog: (r.simLogs || []).find((l) => l.includes('calm:swap')) ?? null };
  rows.push(row); console.log(JSON.stringify(row));
  if (row.err) break;
}
writeFileSync(join(RESULTS, 'duo.json'), JSON.stringify({ label: LABEL, at: new Date().toISOString(), rows }, null, 1) + '\n');
