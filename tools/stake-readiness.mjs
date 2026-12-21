// Read-only. node tools/stake-readiness.mjs exits 1 on failed checks, 2 on
// pending withdrawals, 0 on complete evidence. Human review is always required.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { Connection, PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID as TOKEN, unpackAccount, unpackMint, ExtensionType } from '@solana/spl-token';
import * as S from '../client/stake.mjs';
import { checkSavedRun, runTerms, verifyProgram } from './stake-run-terms.mjs';

const MAIN = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', DEV = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const CALM = new PublicKey('5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump');
const TEST = new PublicKey('58YHYuDFeRqbdr2umNfM6R9ALKYTVYcGamvBZp46PtP7');
const PROGRAM = S.STAKE_PROGRAM_ID, CONFIG = S.configAddress(), VAULT = S.vaultAddress(TEST, TOKEN);
const run = runTerms(['--withdraw-ready', '--current']);
class CheckFailure extends Error {}
function check(ok, reason) { if (!ok) throw new CheckFailure(reason); }

// Match the pool's informational mint extension allowlist. Unknown extensions
// require review, even if the mint itself has no freeze authority.
function extensions(data, allowed) {
  const names = [];
  for (let i = 0; i < data.length;) {
    check(i + 4 <= data.length, 'truncated token extension');
    const type = data.readUInt16LE(i);
    i += 4 + data.readUInt16LE(i + 2);
    check(i <= data.length && allowed.includes(type), 'unsupported token extension ' + (ExtensionType[type] || type));
    names.push(ExtensionType[type]);
  }
  return names;
}
function mintInfo(address, account, authority = null) {
  check(account?.owner.equals(TOKEN), 'mint must be Token-2022');
  const mint = unpackMint(address, account, TOKEN);
  check(mint.isInitialized && mint.decimals === 6 && mint.supply > 0n, 'mint initialization, decimals or supply');
  check(!mint.freezeAuthority, 'mint has a freeze authority');
  check((mint.mintAuthority?.toBase58() ?? null) === authority, 'unexpected mint authority');
  return { mint: address.toBase58(), decimals: mint.decimals, tokenProgram: TOKEN.toBase58(),
    extensions: extensions(mint.tlvData, [18, 19, 20, 21, 22, 23]), mintAuthority: authority, freezeAuthority: null };
}

function accountOk(account, name, size, rent) {
  const tag = createHash('sha256').update('account:' + name).digest().subarray(0, 8);
  check(account?.owner.equals(PROGRAM) && account.data.length === size && account.data.subarray(0, 8).equals(tag), 'invalid ' + name);
  check(Number.isSafeInteger(account.lamports) && rent > 0 && account.lamports >= rent, 'invalid ' + name + ' rent');
}

async function withdrawals(conn, report, record, open) {
  if (!report) return [];
  check(report.genesis === DEV && report.cluster === 'devnet' && report.programSha256 === record.programSha256 &&
    report.programId === record.programId && report.mint === record.mint && report.vault === record.vault &&
    report.config === record.config && report.testMint === true && report.tokenProgram === record.tokenProgram, 'wrong rehearsal report');
  const log = report.actions, wallet = new PublicKey(report.wallet), verified = [];
  checkSavedRun({ ...run, withdraw: false }, log);
  for (const t of run.tiers) {
    const exit = log['unstake' + t.tier];
    if (!exit?.verified) continue;
    checkSavedRun(run, log);
    const lock = log['stake' + t.tier], key = S.positionAddress(wallet, BigInt(lock.id));
    check(lock.position === key.toBase58() && exit.id === lock.id && !open.has(lock.position), 'position not closed');
    const tx = await conn.getTransaction(exit.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
    check(tx && tx.slot === exit.slot && tx.meta?.err === null && tx.transaction.signatures[0] === exit.signature, 'withdrawal receipt not finalized');
    const keys = tx.transaction.message.accountKeys;
    const index = k => keys.findIndex(x => x.equals(k));
    const returned = (side, k) => BigInt(tx.meta[side + 'TokenBalances'].find(x => x.accountIndex === index(k) && x.mint === record.mint)?.uiTokenAmount.amount);
    const delta = k => returned('post', k) - returned('pre', k);
    const amount = BigInt(t.amount) * 1_000_000n;
    check(index(wallet) === 0 && index(PROGRAM) >= 0 && index(key) >= 0 && tx.meta.postBalances[index(key)] === 0 &&
      delta(VAULT) === -amount && delta(S.ataOf(wallet, TEST, TOKEN)) === amount, 'withdrawal token or closure mismatch');
    check(tx.meta.preBalances[index(key)] === lock.exit.rent &&
      BigInt(tx.meta.postBalances[0] - tx.meta.preBalances[0] + tx.meta.fee - lock.exit.rent) === BigInt(lock.exit.reward), 'withdrawal rent or reward mismatch');
    verified.push(t.days);
  }
  return verified;
}

export async function readiness(mainnet, devnet, deployment, record, report = null) {
  check(await mainnet.getGenesisHash() === MAIN, 'wrong mainnet genesis');
  check(await devnet.getGenesisHash() === DEV, 'wrong devnet genesis');
  check(deployment.cluster === 'mainnet' && deployment.mintA === CALM.toBase58() &&
    deployment.decimalsA === 6 && deployment.tokenProgramA === TOKEN.toBase58(), 'wrong mainnet deployment mint');
  const main = mintInfo(CALM, await mainnet.getAccountInfo(CALM, 'finalized'));
  check(record.programId === PROGRAM.toBase58() && record.config === CONFIG.toBase58() &&
    record.vault === VAULT.toBase58() && record.mint === TEST.toBase58() && record.testMint === true &&
    record.tokenProgram === TOKEN.toBase58() && !!record.faucet, 'wrong devnet deployment record');

  // Read all positions and config in a single bank, then reject a concurrent change.
  const { context, value } = await devnet.getProgramAccounts(PROGRAM, { commitment: 'finalized', withContext: true });
  const config = value.find(x => x.pubkey.equals(CONFIG))?.account;
  const positions = value.filter(x => !x.pubkey.equals(CONFIG));
  const batch = await devnet.getMultipleAccountsInfoAndContext([PROGRAM, S.programDataAddress(), CONFIG, TEST, VAULT],
    { commitment: 'finalized', minContextSlot: context.slot });
  const [program, data, latest, testMint, tokenAccount] = batch.value;
  check(config && latest?.data.equals(config.data) && latest.lamports === config.lamports, 'config missing or changed, retry');
  check(program.executable && program.owner.equals(S.UPGRADEABLE_LOADER_ID) && program.data.readUInt32LE(0) === 2 &&
    program.data.subarray(4, 36).equals(S.programDataAddress().toBuffer()) && data.owner.equals(program.owner) &&
    data.data.readUInt32LE(0) === 3 && data.data[12] === 1, 'unexpected devnet loader or upgrade authority');
  const hash = verifyProgram(data.data, record);
  const authority = new PublicKey(data.data.subarray(13, 45)).toBase58();
  const test = mintInfo(TEST, testMint, record.faucet);
  const [rent, lockRent, vaultRent] = await Promise.all([S.CONFIG_SIZE, S.POSITION_SIZE, tokenAccount.data.length]
    .map(size => devnet.getMinimumBalanceForRentExemption(size, 'finalized')));
  accountOk(config, 'Config', S.CONFIG_SIZE, rent);
  const c = S.decodeConfig(config.data);
  check(c.admin.toBase58() === record.admin && authority === record.upgradeAuthority, 'unexpected admin or upgrade authority');
  check(c.mint.equals(TEST) && c.vault.equals(VAULT) && c.tokenProgram.equals(TOKEN) && c.decimals === 6, 'wrong config accounts');
  check(run.tiers.every(t => c.tiers[t.tier].days === t.days && c.tiers[t.tier].weightBps === t.bps), 'wrong current lock tiers');
  const vault = unpackAccount(VAULT, tokenAccount, TOKEN);
  check(vault.owner.equals(CONFIG) && vault.mint.equals(TEST) && vault.isInitialized && !vault.isFrozen &&
    !vault.delegate && !vault.closeAuthority && vaultRent > 0 && tokenAccount.lamports >= vaultRent, 'invalid devnet vault');
  extensions(vault.tlvData, [ExtensionType.ImmutableOwner]);
  let locked = 0n, weighted = 0n, due = 0n, claimed = 0n;
  const open = new Set();
  for (const { pubkey, account } of positions) {
    accountOk(account, 'Position', S.POSITION_SIZE, lockRent);
    const p = S.decodePosition(account.data);
    check(pubkey.equals(S.positionAddress(p.owner, p.id)) && !open.has(pubkey.toBase58()), 'invalid position address');
    open.add(pubkey.toBase58());
    check(p.amount > 0n && p.weightBps === run.tiers[p.tier]?.bps && p.weighted === p.amount * BigInt(p.weightBps) / 10_000n &&
      [run.tiers[p.tier].days, [7, 30, 90][p.tier]].includes((p.unlock - p.start) / 86400), 'invalid position terms');
    locked += p.amount; weighted += p.weighted; due += S.earnedDue(c, p); claimed += p.claimed;
  }
  check(BigInt(open.size) === c.positions && locked === c.totalStaked && weighted === c.totalWeighted && vault.amount >= locked, 'position or vault totals mismatch');
  const remaining = c.fundedTotal - c.claimedTotal, available = BigInt(config.lamports - rent);
  check(claimed <= c.claimedTotal && due <= remaining && remaining <= available, 'reward ledger or rent shortfall');
  const verified = await withdrawals(devnet, report, record, open);
  const pending = run.tiers.map(t => t.days).filter(day => !verified.includes(day));
  return { launch: 'BLOCKED', mainnet: main, devnet: { ...test, slot: context.slot, programId: record.programId,
    programSha256: hash, upgradeSlot: record.upgradeSlot, admin: c.admin.toBase58(), upgradeAuthority: authority, tiers: c.tiers,
    vault: record.vault, vaultRaw: vault.amount, positions: open.size, lockedRaw: locked, weightedRaw: weighted,
    configRent: rent, positionRent: lockRent, vaultRent, funded: c.fundedTotal, claimed: c.claimedTotal, remaining, due, available },
    verifiedWithdrawalDays: verified, pendingWithdrawalDays: pending,
    blockers: [...(pending.length ? ['Pending finalized withdrawals for the current rehearsal'] : []),
      'Independent review of the program, authorities and reward funding', 'Separate owner approval before mainnet deployment'] };
}

const file = p => new URL('../' + p, import.meta.url);
const read = p => readFileSync(file(p), 'utf8').trim();
const rpc = (network, url) => new Connection(url?.trim() || read('keys/rpc.' + network + '.txt'), {
  commitment: 'finalized', disableRetryOnRateLimit: true,
  fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15000) }),
});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const env = process.env;
    const result = await readiness(rpc('mainnet', env.CALM_MAINNET_RPC_URL || env.CALM_RPC_URL),
      rpc('devnet', env.CALM_STAKE_DEVNET_RPC_URL || env.CALM_DEVNET_RPC_URL),
      JSON.parse(read('web/data/deployment.mainnet.json')), JSON.parse(read('web/data/stake.json')).devnet,
      existsSync(file(run.reportFile)) ? JSON.parse(read(run.reportFile)) : null);
    console.log(JSON.stringify(result, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
    process.exitCode = result.pendingWithdrawalDays.length ? 2 : 0;
  } catch (e) {
    // Never forward library errors. They can contain an RPC endpoint and its credentials.
    console.error('BLOCKED:', e instanceof CheckFailure ? e.message : 'check RPC access, deployment metadata and rehearsal receipts');
    process.exitCode = 1;
  }
}
