// Opt-in, real devnet, after node tools/calm-web-build.mjs. Requires Chrome and Playwright.
//   node tools/stake-browser-devnet.mjs --run             one faucet drip, 3 stakes, one fund, one claim
//   node tools/stake-browser-devnet.mjs --withdraw-ready  only close this run's matured positions
// Never included in the offline test suite. Keep the report and the dedicated test wallet for later runs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction, VersionedTransaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { b58encode } from '../web-src/bounty-core.mjs';
import * as S from '../client/stake.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8').trim();
const REPORT = join(ROOT, 'data/site-devnet/stake-browser-report.json');
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const ONE = 1_000_000n, FUND = 3_600_000;
const tiers = [100, 200, 240].map((amount, tier) => ({
  amount, tier, days: [7, 30, 90][tier], bps: [10000, 15000, 25000][tier],
}));
const mode = process.argv[2];
if (!['--run', '--withdraw-ready'].includes(mode) || process.argv.length !== 3) {
  console.log('usage: node tools/stake-browser-devnet.mjs --run | --withdraw-ready');
  process.exit(2);
}
const withdraw = mode === '--withdraw-ready';
let server, browser, page;
const safe = (s) => String(s).replace(/(?:https?|wss?):\/\/\S+/gi, '[url]').replace(/\[[\d,\s]{80,}\]/g, '[redacted]').slice(0, 420);
const iso = (ts) => new Date(ts * 1000).toISOString();

async function main() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const record = JSON.parse(read('web/data/stake.json')).devnet;
  const rpc = read('keys/rpc.devnet.txt'), conn = new Connection(rpc, 'confirmed');
  assert.equal(await conn.getGenesisHash(), GENESIS, 'devnet only');
  const mint = new PublicKey('58YHYuDFeRqbdr2umNfM6R9ALKYTVYcGamvBZp46PtP7');
  const tokenProgram = TOKEN_2022_PROGRAM_ID, config = S.configAddress(), vault = S.vaultAddress(mint, tokenProgram);
  const expected = { programId: S.STAKE_PROGRAM_ID.toBase58(), config: config.toBase58(), mint: mint.toBase58(),
    vault: vault.toBase58(), tokenProgram: tokenProgram.toBase58(), testMint: true };
  for (const [k, v] of Object.entries(expected)) assert.equal(record[k], v, 'unexpected deployment: ' + k);
  // A lock can last months. Never silently continue an older test with new program code.
  const executable = await conn.getAccountInfo(S.STAKE_PROGRAM_ID, 'finalized');
  assert(executable?.executable && executable.owner.toBase58() === 'BPFLoaderUpgradeab1e11111111111111111111111');
  assert.equal(executable.data.readUInt32LE(0), 2);
  const programData = await conn.getAccountInfo(new PublicKey(executable.data.subarray(4, 36)), 'finalized');
  assert(programData?.owner.equals(executable.owner) && programData.data.readUInt32LE(0) === 3);
  const hash = createHash('sha256').update(programData.data.subarray(45)).digest('hex');
  assert.equal(hash, record.programSha256, 'devnet program changed, review the deployed code first');
  assert.equal(Number(programData.data.readBigUInt64LE(4)), record.upgradeSlot, 'unexpected program deployment slot');
  const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(read('keys/stake-lab.devnet.json'))));
  const owner = wallet.publicKey, address = owner.toBase58(), ata = S.ataOf(owner, mint, tokenProgram);
  const report = existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, 'utf8')) : {
    cluster: 'devnet', genesis: GENESIS, wallet: address, ...expected, started: new Date().toISOString(), actions: {},
  };
  for (const [k, v] of Object.entries({ ...expected, wallet: address, genesis: GENESIS })) assert.equal(report[k], v);
  if (report.programSha256) assert.equal(report.programSha256, hash, 'program has changed since this run');
  report.programSha256 = hash;
  const log = report.actions;
  function save() {
    report.updated = new Date().toISOString();
    mkdirSync(dirname(REPORT), { recursive: true });
    writeFileSync(REPORT + '.tmp', JSON.stringify(report, (_, v) => typeof v === 'bigint' ? String(v) : v, 2) + '\n');
    renameSync(REPORT + '.tmp', REPORT);
  }
  const position = (tier) => S.positionAddress(owner, BigInt(log['stake' + tier].id));
  const chainTime = async () => Number((await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY)).data.readBigInt64LE(32));
  async function state() {
    const { context, value: [cfg, balance, tokens, pool] } = await conn.getMultipleAccountsInfoAndContext([config, owner, ata, vault]);
    assert(cfg.owner.equals(S.STAKE_PROGRAM_ID) && pool.owner.equals(tokenProgram));
    const c = S.decodeConfig(cfg.data);
    assert(c.mint.equals(mint) && c.vault.equals(vault) && c.tokenProgram.equals(tokenProgram) && c.decimals === 6);
    assert(!owner.equals(c.admin) && address !== record.faucet);
    const vaultRaw = pool.data.readBigUInt64LE(64);
    assert(vaultRaw >= c.totalStaked);
    return { slot: context.slot, lamports: balance?.lamports || 0, tokens: String(tokens?.data.readBigUInt64LE(64) ?? 0n),
      vault: String(vaultRaw), staked: String(c.totalStaked), weighted: String(c.totalWeighted), funded: String(c.fundedTotal), claimed: String(c.claimedTotal) };
  }
  async function getPos(t) {
    const key = position(t.tier), account = await conn.getAccountInfo(key);
    assert(account?.owner.equals(S.STAKE_PROGRAM_ID), 'missing position ' + key);
    const p = S.decodePosition(account.data);
    assert(p.owner.equals(owner) && p.id === BigInt(log['stake' + t.tier].id));
    assert.equal(p.amount, BigInt(t.amount) * ONE);
    assert.equal(p.tier, t.tier); assert.equal(p.weightBps, t.bps);
    assert.equal(p.weighted, p.amount * BigInt(t.bps) / 10000n);
    assert.equal(p.unlock - p.start, 86400 * t.days);
    return { key, p, rent: account.lamports };
  }
  const cfg = async () => S.decodeConfig((await conn.getAccountInfo(config)).data);
  const first = await state();
  if (existsSync(REPORT)) save();
  if (withdraw) assert(log.fund?.verified && log.claim?.verified, 'run the flow first');
  if (!existsSync(REPORT)) {
    assert(first.lamports === 0 && first.tokens === '0', 'need an empty dedicated devnet wallet');
    assert.equal((await conn.getSignaturesForAddress(owner, { limit: 1 })).length, 0, 'previous transactions found without a report');
    report.initial = first; save();
  }
  console.log('devnet wallet', address, 'report', REPORT);
  if (!withdraw && log.claim?.verified) { console.log('flow already verified, no new transactions'); return; }
  if (!withdraw) {
    const c = await cfg();
    for (const t of tiers) assert.deepEqual(c.tiers[t.tier], { tier: t.tier, days: t.days, weightBps: t.bps });
  }
  const port = 24000 + Math.floor(Math.random() * 10000), origin = 'http://127.0.0.1:' + port;
  assert(read('tools/calm-serve.mjs').includes('CALM_SERVE_HOST'), 'need a loopback-only local server');
  server = spawn(process.execPath, ['tools/calm-serve.mjs', String(port)], {
    cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, CALM_SERVE_HOST: '127.0.0.1', CALM_ORIGINS: origin, CALM_SITE_ORIGIN: origin, CALM_CLUSTER: 'devnet',
      CALM_RPC_URL: rpc, CALM_STAKE_DEVNET_RPC_URL: rpc, CALM_DEVNET_RPC_URL: rpc, FAUCET_KEY: 'disabled',
      STAKE_FAUCET_KEY: withdraw || log.faucet ? '' : read('keys/stake-faucet.devnet.json') },
  });
  await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  server.stdout.resume();
  const summary = async () => {
    const j = await fetch(origin + '/api/stake/summary?cluster=devnet&wallet=' + address).then(r => r.json());
    assert(j.ok && j.cluster === 'devnet' && j.testMint && j.deployed && j.mint === record.mint && j.program === record.programId && j.config === record.config && j.vault === record.vault && j.wallet.address === address);
    return j.wallet.positions;
  };
  await summary();
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(30000);
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    const allowed = !u.pathname.startsWith('/api/') || ['/api/config', '/api/stake/summary', '/api/rpc-devnet', '/api/stake/faucet'].includes(u.pathname);
    return u.origin === origin && allowed ? route.continue() : route.abort();
  });
  let requested;
  await page.exposeFunction('signLab', async (bytes, chain) => {
    const r = requested; requested = null;
    assert.equal(page.url(), origin + '/stake');
    assert(r && !log[r.label] && chain === 'solana:devnet');
    const tx = Transaction.from(Buffer.from(bytes));
    assert(tx.signatures.length === 1 && tx.signatures[0].publicKey.equals(owner) && !tx.signatures[0].signature);
    const tier = r.t.tier;
    const id = r.kind === 'stake' ? tx.instructions.at(-1).data.readBigUInt64LE(17) : BigInt(log['stake' + tier].id);
    const args = { owner, mint, tokenProgram, id };
    const want = new Transaction({ feePayer: owner, recentBlockhash: tx.recentBlockhash })
      .add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }));
    if (r.kind === 'stake') want.add(S.stakeIx({ ...args, tier, amount: BigInt(r.t.amount) * ONE }));
    else if (r.kind === 'claim') want.add(S.claimIx(args));
    else {
      assert(withdraw && r.kind === 'unstake');
      assert((await getPos(r.t)).p.unlock <= await chainTime());
      want.add(createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, mint, tokenProgram), S.unstakeIx(args));
    }
    assert(want.serialize({ requireAllSignatures: false, verifySignatures: false }).equals(Buffer.from(bytes)), 'unexpected wallet request');
    assert((await conn.isBlockhashValid(tx.recentBlockhash, { commitment: 'confirmed' })).value);
    want.sign(wallet);
    // Persist intent before handing back the signed transaction. A retry only reads its receipt.
    log[r.label] = { id: String(id), signature: b58encode(want.signature), before: r.before };
    save();
    return [...want.serialize()];
  });
  await page.addInitScript(({ address, key }) => {
    const account = { address, publicKey: Uint8Array.from(key), chains: ['solana:devnet'] };
    addEventListener('wallet-standard:app-ready', (e) => e.detail.register({
      name: 'Devnet lab', accounts: [account], chains: account.chains,
      features: { 'standard:connect': { connect: async () => ({ accounts: [account] }) },
        'solana:signTransaction': { signTransaction: async ({ transaction, chain }) =>
          [{ signedTransaction: Uint8Array.from(await window.signLab([...transaction], chain)) }] } },
    }));
  }, { address, key: [...owner.toBytes()] });
  const open = async () => {
    await page.goto(origin + '/stake');
    await page.locator('.sk-connect').click();
    await page.locator('.sk-wpick').click();
    await page.locator('.sk-bal').filter({ hasText: /devnet/i }).waitFor();
  };
  const row = (t) => page.locator('.sk-li:not(.hd)')
    .filter({ has: page.locator('.sk-amtc', { hasText: t.amount + ' $calm' }) })
    .filter({ has: page.locator('[data-k="lock"]', { hasText: t.days + ' days' }) });
  async function submit(label, kind, t) {
    if (log[label]) return;
    await open();
    if (kind === 'stake') {
      await page.locator('#sk-amt').fill(String(t.amount));
      await page.locator('.sk-tier').nth(t.tier).click();
      await page.locator('.sk-go').click();
    } else await row(t).locator('.sk-' + kind).click();
    const sign = page.locator('.sk-sign');
    await sign.waitFor();
    requested = { label, kind, t, before: await state() };
    await sign.click();
    await page.waitForFunction(() => document.querySelector('.sk-conf')?.hidden || !document.querySelector('.sk-sign')?.disabled, null, { timeout: 135000 });
    assert(log[label]?.signature, 'wallet request failed');
  }
  async function receipt(label) {
    const entry = log[label];
    let tx;
    for (let i = 0; !tx && i < 25; i++) {
      if (i) await sleep(800);
      tx = await conn.getTransaction(entry.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    }
    assert(tx?.meta && !tx.meta.err, label + ' unconfirmed or failed. Inspect the saved signature before retrying.');
    const keys = tx.transaction.message.accountKeys;
    const at = key => keys.findIndex(k => key.equals(k));
    assert(at(owner) >= 0);
    entry.fee = tx.meta.fee;
    entry.slot = tx.slot;
    entry.ownerLamportsDelta = tx.meta.postBalances[at(owner)] - tx.meta.preBalances[at(owner)];
    const token = (side, key) => BigInt(tx.meta[side + 'TokenBalances'].find(a => a.accountIndex === at(key))?.uiTokenAmount.amount || '0');
    entry.tokenDelta = String(token('post', ata) - token('pre', ata));
    entry.vaultDelta = String(token('post', vault) - token('pre', vault));
    entry.after = await state();
    save();
    console.log(label, entry.signature, 'slot', entry.slot);
    return entry;
  }
  if (withdraw) {
    for (const t of tiers) {
      const label = 'unstake' + t.tier;
      assert(log['stake' + t.tier]?.verified);
      if (log[label]?.verified) continue;
      if (!log[label]) {
        const { p, rent } = await getPos(t);
        if (p.unlock > await chainTime()) { console.log('still locked', t.days, 'days until', iso(p.unlock)); continue; }
        log['stake' + t.tier].exit = { rent, reward: String(S.claimable(await cfg(), p)) };
        save();
        await submit(label, 'unstake', t);
      }
      const exit = log['stake' + t.tier].exit;
      const entry = await receipt(label);
      assert.equal(BigInt(entry.tokenDelta), BigInt(t.amount) * ONE);
      assert.equal(entry.vaultDelta, '-' + entry.tokenDelta);
      assert.equal(await conn.getAccountInfo(position(t.tier)), null);
      assert.equal(BigInt(entry.ownerLamportsDelta + entry.fee - exit.rent), BigInt(exit.reward));
      assert(!(await summary()).some(p => p.id === entry.id));
      entry.verified = true; save();
    }
    const closed = tiers.filter(t => log['unstake' + t.tier]?.verified).length;
    console.log('verified devnet withdrawals', closed + '/' + tiers.length);
    if (closed === tiers.length) {
      report.withdrawalsVerified = true;
      report.final = await state();
      save();
    }
    return;
  }
  if (!log.faucet) {
    assert.equal(first.lamports, 0, 'faucet may have landed previously, check the wallet first');
    await open();
    const response = page.waitForResponse(r => r.url() === origin + '/api/stake/faucet', { timeout: 95000 });
    await page.locator('.sk-faucet').click();
    const result = await (await response).json();
    assert(result.ok && result.signature, result.error || 'faucet failed');
    log.faucet = { signature: result.signature, before: first }; save();
  }
  if (!log.faucet.verified) {
    const drip = await receipt('faucet');
    assert.equal(drip.tokenDelta, String(10000n * ONE));
    assert.equal(drip.ownerLamportsDelta, 10_000_000);
    drip.verified = true; save();
    await sleep(2300); // the local balance endpoint may still have the pre-drip value
  }
  for (const t of tiers) {
    const label = 'stake' + t.tier;
    if (log[label]?.verified) { await getPos(t); continue; }
    await submit(label, 'stake', t);
    const entry = await receipt(label);
    const { key, p, rent } = await getPos(t);
    assert.equal(BigInt(entry.vaultDelta), p.amount);
    assert.equal(BigInt(entry.tokenDelta), -p.amount);
    assert.equal(entry.ownerLamportsDelta + entry.fee, -rent);
    assert.equal(S.claimable(await cfg(), p), 0n);
    Object.assign(entry, { position: key.toBase58(), amount: t.amount, tier: t.tier, days: t.days, weightBps: t.bps,
      weightedRaw: String(p.weighted), start: iso(p.start), unlock: iso(p.unlock), rent, verified: true });
    save();
  }
  if (!report.earlyRejection) {
    const tx = new Transaction({ feePayer: owner, recentBlockhash: (await conn.getLatestBlockhash()).blockhash })
      .add(S.unstakeIx({ owner, mint, tokenProgram, id: BigInt(log.stake0.id) }));
    const { value, context } = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, commitment: 'confirmed' });
    assert(value.err && value.logs.some(line => /Locked|still locked/.test(line)));
    report.earlyRejection = { simulated: true, slot: context.slot, reason: 'Locked', err: value.err }; save();
    console.log('early unlock refused');
  }
  if (!log.fund) {
    const before = await state();
    assert(before.lamports > FUND + 50_000);
    const tx = new Transaction({ feePayer: owner, recentBlockhash: (await conn.getLatestBlockhash()).blockhash })
      .add(S.fundIx({ funder: owner, lamports: FUND }));
    tx.sign(wallet);
    log.fund = { signature: b58encode(tx.signature), amount: FUND, before }; save();
    assert.equal(await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' }), log.fund.signature);
  }
  if (!log.fund.verified) {
    const entry = await receipt('fund');
    assert.equal(entry.ownerLamportsDelta + entry.fee, -FUND);
    const c = await cfg(), api = await summary();
    assert.equal(c.fundedTotal - BigInt(entry.before.funded), BigInt(FUND));
    for (const t of tiers) {
      const { p } = await getPos(t), due = S.claimable(c, p);
      const proportional = (BigInt(FUND) * p.weighted) / BigInt(entry.before.weighted);
      assert(due > 0n && due >= proportional - 1n && due <= proportional + 1n);
      assert.equal(api.find(v => v.id === p.id.toString())?.claimableLamports, due.toString());
      log['stake' + t.tier].rewardLamports = String(due);
    }
    entry.verified = true; save();
  }
  const middle = tiers[1];
  await submit('claim', 'claim', middle);
  const claimed = await receipt('claim');
  assert.equal(BigInt(claimed.ownerLamportsDelta + claimed.fee), BigInt(log.stake1.rewardLamports));
  const { p } = await getPos(middle);
  assert.equal(p.claimed, BigInt(log.stake1.rewardLamports));
  assert.equal(S.claimable(await cfg(), p), 0n);
  assert.equal((await summary()).find(v => v.id === log.stake1.id)?.claimableLamports, '0');
  await open();
  const again = row(middle).locator('.sk-claim');
  await again.waitFor();
  assert(await again.isDisabled(), 'second claim should be unavailable');
  Object.assign(claimed, { secondClaimDisabled: true, verified: true }); save();
  console.log('stake flow verified. Run --withdraw-ready at each unlock to check the return of principal.');
}

try { await main(); }
catch (error) {
  if (page) console.error(safe(await page.locator('.sk-msg').textContent({ timeout: 700 }).catch(() => '')));
  console.error('devnet test stopped:', safe(error.message), safe(error.stack?.split('\n').find(l => l.includes('stake-browser-devnet.mjs:')) || ''));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
}
