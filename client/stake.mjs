// calm-stake (stake/programs/calm-stake): addresses, account decoding, reward math and instruction
// builders (@solana/web3.js 1.x). The layouts here are the program's, byte for byte; tests/stake.mjs
// checks them against an account the program wrote.
import { PublicKey, TransactionInstruction, SystemProgram } from '@solana/web3.js';

export const STAKE_PROGRAM_ID = new PublicKey('stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr');
export const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const UPGRADEABLE_LOADER_ID = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const PRECISION = 10n ** 18n;
// Equal to ENTRY_TAG in calm-stake. Both versions use the same account layout.
export const ENTRY_TAG = 1n << 127n;
export const CONFIG_SIZE = 220; // 8 + Config::INIT_SPACE
export const POSITION_SIZE = 116; // 8 + Position::INIT_SPACE
/** The longest lock a tier can have (MAX_DAYS in calm-stake). A position opened earlier keeps its own term. */
export const MAX_DAYS = 30;

const enc = new TextEncoder();
const toBuf = (u8) => (typeof Buffer !== 'undefined' ? Buffer.from(u8) : u8);
const cat = (...parts) => { const n = parts.reduce((s, p) => s + p.length, 0); const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
const u64 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
// Anchor's instruction discriminators: sha256("global:<name>")[..8], precomputed so the browser needs no hash
const DISC = {
  initialize: 'afaf6d1f0d989bed', stake: 'ceb0ca12c8d1b36c', fund: 'dabc6fdd9871ae07', claim: '3ec6d6c1d59f6cd2',
  unstake: '5a5f6b2acd7c32e1', set_tiers: 'aa836daf9cd6b179', set_admin: 'fba300345bc2bb5c',
};
const hex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
export const DISCRIMINATORS = DISC;
export const discriminator = (name) => hex(DISC[name]);

export const configAddress = (programId = STAKE_PROGRAM_ID) => PublicKey.findProgramAddressSync([enc.encode('config')], programId)[0];
export const positionAddress = (owner, id, programId = STAKE_PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([enc.encode('position'), owner.toBytes(), u64(id)], programId)[0];
export const ataOf = (owner, mint, tokenProgram) =>
  PublicKey.findProgramAddressSync([owner.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ATA_PROGRAM_ID)[0];
/** The vault: the config account's associated token account for the staked mint. */
export const vaultAddress = (mint, tokenProgram, programId = STAKE_PROGRAM_ID) => ataOf(configAddress(programId), mint, tokenProgram);

/** The program's ProgramData account: it records the upgrade authority, the only key initialize accepts. */
export const programDataAddress = (programId = STAKE_PROGRAM_ID) => PublicKey.findProgramAddressSync([programId.toBytes()], UPGRADEABLE_LOADER_ID)[0];

const view = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const u128At = (v, o) => v.getBigUint64(o, true) | (v.getBigUint64(o + 8, true) << 64n);
const keyAt = (d, o) => new PublicKey(d.subarray(o, o + 32));

export function decodeConfig(data) {
  const d = Uint8Array.from(data);
  if (d.length < CONFIG_SIZE) throw new Error('not a calm-stake config account');
  const v = view(d);
  return {
    admin: keyAt(d, 8), mint: keyAt(d, 40), vault: keyAt(d, 72), tokenProgram: keyAt(d, 104),
    decimals: d[136], bump: d[137],
    tiers: [0, 1, 2].map((i) => ({ tier: i, days: v.getUint32(138 + i * 6, true), weightBps: v.getUint16(142 + i * 6, true) })),
    accRewardPerShare: u128At(v, 156), totalWeighted: u128At(v, 172),
    totalStaked: v.getBigUint64(188, true), fundedTotal: v.getBigUint64(196, true), claimedTotal: v.getBigUint64(204, true), positions: v.getBigUint64(212, true),
  };
}

export function decodePosition(data) {
  const d = Uint8Array.from(data);
  if (d.length < POSITION_SIZE) throw new Error('not a calm-stake position account');
  const v = view(d);
  const rewardDebt = u128At(v, 91);
  const rewardEntry = rewardDebt & ENTRY_TAG ? rewardDebt ^ ENTRY_TAG : null;
  return {
    owner: keyAt(d, 8), id: v.getBigUint64(40, true), amount: v.getBigUint64(48, true), tier: d[56], weightBps: v.getUint16(57, true),
    weighted: u128At(v, 59), start: Number(v.getBigInt64(75, true)), unlock: Number(v.getBigInt64(83, true)),
    rewardDebt, rewardEntry, rewardModel: rewardEntry === null ? 'legacy' : 'checkpoint',
    claimed: v.getBigUint64(107, true), bump: d[115],
  };
}

/** Unpaid earnings in lamports, before the program's funded-balance cap. */
export function earnedDue(config, position) {
  const { weighted, rewardDebt, claimed } = position;
  const acc = config.accRewardPerShare;
  const due = rewardDebt & ENTRY_TAG
    ? (weighted * (acc - (rewardDebt ^ ENTRY_TAG))) / PRECISION - claimed
    : (weighted * acc) / PRECISION - rewardDebt;
  // RPC snapshots of the config and the position can straddle a claim.
  return due > 0n ? due : 0n;
}

/** Lamports payable now. Pure calculations without a funding ledger return gross due. */
export function claimable(config, position) {
  const due = earnedDue(config, position);
  if (config.fundedTotal == null || config.claimedTotal == null) return due;
  const remaining = config.fundedTotal - config.claimedTotal;
  return remaining <= 0n ? 0n : due < remaining ? due : remaining;
}
/** A position's share of the pool's weighted stake, 0..1. */
export const shareOf = (config, position) => (config.totalWeighted ? Number((position.weighted * 1_000_000n) / config.totalWeighted) / 1e6 : 0);

const ix = (keys, data, programId) => new TransactionInstruction({ programId, keys, data: toBuf(data) });
const w = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey) => ({ pubkey, isSigner: false, isWritable: false });

/** Lock `amount` (base units) in `tier` (0, 1, 2). `id` is any number not used by this owner's open positions. */
export function stakeIx({ owner, mint, tokenProgram, amount, tier, id, ownerTokens = ataOf(owner, mint, tokenProgram), programId = STAKE_PROGRAM_ID }) {
  return ix([w(owner, true), w(configAddress(programId)), w(positionAddress(owner, id, programId)), r(mint), w(ownerTokens), w(vaultAddress(mint, tokenProgram, programId)), r(tokenProgram), r(SystemProgram.programId)],
    cat(discriminator('stake'), u64(amount), Uint8Array.of(tier), u64(id)), programId);
}
export function claimIx({ owner, id, programId = STAKE_PROGRAM_ID }) {
  return ix([w(owner, true), w(configAddress(programId)), w(positionAddress(owner, id, programId))], discriminator('claim'), programId);
}
/** After the unlock time: pays the claimable SOL, returns the tokens and closes the position. */
export function unstakeIx({ owner, id, mint, tokenProgram, ownerTokens = ataOf(owner, mint, tokenProgram), programId = STAKE_PROGRAM_ID }) {
  return ix([w(owner, true), w(configAddress(programId)), w(positionAddress(owner, id, programId)), r(mint), w(ownerTokens), w(vaultAddress(mint, tokenProgram, programId)), r(tokenProgram)],
    discriminator('unstake'), programId);
}
/** Anyone: add `lamports` of SOL rewards, shared at once over every open position by weighted stake. */
export function fundIx({ funder, lamports, programId = STAKE_PROGRAM_ID }) {
  return ix([w(funder, true), w(configAddress(programId)), r(SystemProgram.programId)], cat(discriminator('fund'), u64(lamports)), programId);
}
/** The admin: the three tiers for new stakes, as [{ days, weightBps }]. Open positions keep their own terms. */
export function setTiersIx({ admin, tiers, programId = STAKE_PROGRAM_ID }) {
  if (tiers.length !== 3) throw new Error('three tiers');
  const body = new Uint8Array(18), v = new DataView(body.buffer);
  tiers.forEach(({ days, weightBps }, i) => {
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS || !Number.isInteger(weightBps) || weightBps < 10_000 || weightBps > 50_000) throw new Error('bad tier');
    v.setUint32(i * 6, days, true); v.setUint16(i * 6 + 4, weightBps, true);
  });
  return ix([{ pubkey: admin, isSigner: true, isWritable: false }, w(configAddress(programId))], cat(discriminator('set_tiers'), body), programId);
}
/** Once, by the program's upgrade authority (who becomes the admin), after creating the vault (the config's associated token account). */
export function initializeIx({ admin, mint, tokenProgram, programId = STAKE_PROGRAM_ID }) {
  return ix([w(admin, true), w(configAddress(programId)), r(mint), r(vaultAddress(mint, tokenProgram, programId)), r(tokenProgram), r(SystemProgram.programId), r(programDataAddress(programId))],
    discriminator('initialize'), programId);
}
