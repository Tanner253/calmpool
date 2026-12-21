// calm-stake's JavaScript side, offline: client/stake.mjs and /api/stake/summary (web-src/stake-api.mjs).
//  1. discriminators: the precomputed bytes are sha256("global:<name>")[..8]
//  2. layouts: the decoders' offsets follow the Rust structs' field order and sizes (read from lib.rs)
//  3. instruction builders: account order and writability match each #[derive(Accounts)] struct in lib.rs
//  4. the handler on a stubbed RPC: totals, a wallet's positions and claimable SOL, hostile input
// The program itself is tested on LiteSVM (stake/programs/calm-stake/tests/stake.rs).
//   node tests/stake.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import * as S from '../client/stake.mjs';
import handler, { summary, units, pickCluster, walletKey, StakeError } from '../web-src/stake-api.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIB = readFileSync(join(ROOT, 'stake', 'programs', 'calm-stake', 'src', 'lib.rs'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const throwsCode = async (f, code, m) => { try { await f(); ok(false, `${m}: no throw`); } catch (e) { ok(e instanceof StakeError && e.code === code, `${m}: ${e.code || e.message}`); } };

// 1. discriminators
for (const [name, h] of Object.entries(S.DISCRIMINATORS)) eq(h, createHash('sha256').update(`global:${name}`).digest().subarray(0, 8).toString('hex'), `discriminator ${name}`);
for (const fn of [...LIB.matchAll(/pub fn (\w+)\(ctx: Context/g)].map((m) => m[1])) ok(S.DISCRIMINATORS[fn], `every instruction has a discriminator: ${fn}`);

// 2. layouts, from lib.rs: each struct's fields in order, with Borsh sizes
const SIZE = { Pubkey: 32, u8: 1, u16: 2, u32: 4, u64: 8, i64: 8, u128: 16, '[Tier; TIERS]': 18 };
function fields(struct) {
  const body = LIB.match(new RegExp(`pub struct ${struct} \\{([^}]*)\\}`))[1];
  let o = 8;
  return Object.fromEntries([...body.matchAll(/pub (\w+): ([^,\n]+),/g)].map(([, n, t]) => { const at = o; o += SIZE[t.trim()]; return [n, at]; }).concat([['__size', o]]));
}
const CF = fields('Config'), PF = fields('Position');
eq(CF.__size, S.CONFIG_SIZE, 'config size'); eq(PF.__size, S.POSITION_SIZE, 'position size');
eq([CF.admin, CF.mint, CF.vault, CF.token_program, CF.decimals, CF.bump, CF.tiers, CF.acc_reward_per_share, CF.total_weighted, CF.total_staked, CF.funded_total, CF.claimed_total, CF.positions],
  [8, 40, 72, 104, 136, 137, 138, 156, 172, 188, 196, 204, 212], 'config offsets match decodeConfig');
eq([PF.owner, PF.id, PF.amount, PF.tier, PF.weight_bps, PF.weighted, PF.start, PF.unlock, PF.reward_debt, PF.claimed, PF.bump],
  [8, 40, 48, 56, 57, 59, 75, 83, 91, 107, 115], 'position offsets match decodePosition');

// synthetic accounts in the program's layout
const put128 = (b, o, v) => { b.writeBigUInt64LE(BigInt(v) & ((1n << 64n) - 1n), o); b.writeBigUInt64LE(BigInt(v) >> 64n, o + 8); };
const PROGRAM = S.STAKE_PROGRAM_ID;
const T22 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const MINT = Keypair.generate().publicKey, ADMIN = Keypair.generate().publicKey;
function configBuf({ acc, tw, staked, funded, claimed, positions }) {
  const b = Buffer.alloc(S.CONFIG_SIZE);
  ADMIN.toBuffer().copy(b, 8); MINT.toBuffer().copy(b, 40); S.vaultAddress(MINT, T22).toBuffer().copy(b, 72); T22.toBuffer().copy(b, 104);
  b[136] = 6; b[137] = 255;
  [[7, 10000], [14, 15000], [30, 25000]].forEach(([d, w], i) => { b.writeUInt32LE(d, 138 + i * 6); b.writeUInt16LE(w, 142 + i * 6); });
  put128(b, 156, acc); put128(b, 172, tw); b.writeBigUInt64LE(BigInt(staked), 188); b.writeBigUInt64LE(BigInt(funded), 196); b.writeBigUInt64LE(BigInt(claimed), 204); b.writeBigUInt64LE(BigInt(positions), 212);
  return b;
}
function positionBuf({ owner, id, amount, tier, w, start, days, debt, claimed }) {
  const b = Buffer.alloc(S.POSITION_SIZE);
  owner.toBuffer().copy(b, 8); b.writeBigUInt64LE(BigInt(id), 40); b.writeBigUInt64LE(BigInt(amount), 48); b[56] = tier; b.writeUInt16LE(w, 57);
  put128(b, 59, (BigInt(amount) * BigInt(w)) / 10000n); b.writeBigInt64LE(BigInt(start), 75); b.writeBigInt64LE(BigInt(start + days * 86400), 83); put128(b, 91, debt); b.writeBigUInt64LE(BigInt(claimed), 107); b[115] = 254;
  return b;
}
// two stakers: alice 1,000 calm at 1x, bob 1,000 at 2.5x; 3.5 SOL funded, so acc = 3.5e9 * 1e18 / 3.5e9 = 1e18
const ONE = 1_000_000n;
const cfg = configBuf({ acc: 10n ** 18n, tw: 3500n * ONE, staked: 2000n * ONE, funded: 3_500_000_000n, claimed: 500_000_000n, positions: 2 });
const c = S.decodeConfig(cfg);
eq([c.admin.toBase58(), c.mint.toBase58(), c.decimals, c.tiers.map((t) => [t.days, t.weightBps]), c.totalStaked.toString(), c.positions.toString()],
  [ADMIN.toBase58(), MINT.toBase58(), 6, [[7, 10000], [14, 15000], [30, 25000]], (2000n * ONE).toString(), '2'], 'decodeConfig');
const alice = Keypair.generate().publicKey, bob = Keypair.generate().publicKey;
const T0 = 1_800_000_000;
const pa = positionBuf({ owner: alice, id: 1, amount: 1000n * ONE, tier: 0, w: 10000, start: T0, days: 7, debt: 0n, claimed: 0 });
// opened when the third tier was 90 days: it must keep its own term under today's 7, 14, 30
const pb = positionBuf({ owner: bob, id: 9, amount: 1000n * ONE, tier: 2, w: 25000, start: T0, days: 90, debt: 0n, claimed: 0 });
const da = S.decodePosition(pa);
eq([da.owner.toBase58(), da.id.toString(), da.weighted.toString(), da.unlock - da.start], [alice.toBase58(), '1', (1000n * ONE).toString(), 7 * 86400], 'decodePosition');
eq(S.claimable(c, da).toString(), '1000000000', 'alice claims 1 SOL of 3.5');
eq(S.claimable(c, S.decodePosition(pb)).toString(), '2500000000', 'bob claims 2.5 SOL');
ok(Math.abs(S.shareOf(c, da) - 1000 / 3500) < 1e-6, 'share');

// The high bit at offset 91 distinguishes accumulator checkpoints from v1 debts.
eq([da.rewardModel, da.rewardEntry], ['legacy', null], 'an untagged zero is a legacy account');
ok(S.ENTRY_TAG === 1n << 127n, 'entry marker is the high bit');
ok(((1n << 64n) - 1n) * S.PRECISION < S.ENTRY_TAG, 'all entry accumulators fit below the high bit');
{
  const make = (amount, debt, claimed = 0n) => S.decodePosition(positionBuf({
    owner: alice, id: 12, amount, tier: 0, w: 10000, start: T0, days: 7, debt, claimed,
  }));
  const initial = 1_000_000_000n * S.PRECISION / (3n * ONE);
  const later = 600_000_000n * S.PRECISION / (7n * ONE);
  const pool = { accRewardPerShare: initial + later, fundedTotal: 1_600_000_000n, claimedTotal: 0n };
  const first = make(3n * ONE, S.ENTRY_TAG);
  const next = make(2n * ONE, S.ENTRY_TAG | initial);
  const old = make(2n * ONE, 2n * ONE * initial / S.PRECISION);
  ok(first.rewardModel === 'checkpoint' && first.rewardEntry === 0n, 'tagged zero locks at genesis');
  ok(next.rewardEntry === initial && next.rewardDebt === (S.ENTRY_TAG | initial), 'decode the checkpoint without losing its raw bytes');
  ok(S.claimable({ ...pool, accRewardPerShare: initial }, next) === 0n, 'no retroactive earnings');
  ok(S.claimable(pool, first) === 1_257_142_857n, 'earliest position gets both deposits');
  ok(S.claimable(pool, next) === 171_428_571n, 'late positions share only the second deposit');
  ok(S.claimable(pool, first) + 2n * S.claimable(pool, next) === pool.fundedTotal - 1n, 'total claims leave one lamport rounding dust');
  const claimed = make(3n * ONE, S.ENTRY_TAG, 999_999_999n);
  ok(S.claimable(pool, claimed) === 257_142_858n, 'an earlier claim preserves a fractional balance');
  ok(S.claimable(pool, make(3n * ONE, S.ENTRY_TAG, 1_257_142_857n)) === 0n, 'repeat claim is zero');
  ok(S.earnedDue(pool, old) === 171_428_572n, 'legacy accounts retain whole-lamport debt math');
  const last = { ...pool, claimedTotal: 1_428_571_429n };
  ok(S.claimable(last, old) === 171_428_571n, 'legacy amount payable is bounded by recorded funds');
  ok(S.claimable(last, first) === 171_428_571n, 'mixed pool shortfall also caps checkpoint payouts');
  ok(S.claimable({ ...pool, claimedTotal: pool.fundedTotal }, old) === 0n, 'no payout after all funds claimed');
  ok(S.claimable({ ...pool, accRewardPerShare: 0n }, next) === 0n, 'a stale snapshot cannot report negative SOL');
  const high = 1_000_000_000n * S.PRECISION;
  const large = make(1_000_000n * ONE, S.ENTRY_TAG | high);
  ok(S.claimable({ ...pool, accRewardPerShare: high + 999_999n }, large) === 0n, 'very large pre-entry history excluded');
  ok(S.claimable({ ...pool, accRewardPerShare: high + 1_000_000n }, large) === 1n, 'first lamport after a large entry checkpoint');
}

// 3. instruction builders against the Accounts structs
function accounts(struct) {
  const body = LIB.match(new RegExp(`pub struct ${struct}<'info> \\{([\\s\\S]*?)\\n\\}`))[1];
  const out = []; let attrs = '';
  for (const line of body.split('\n')) {
    if (line.includes('#[account(')) attrs += line;
    const m = line.match(/pub (\w+): /);
    if (m) { out.push({ name: m[1], writable: /\bmut\b|\binit\b/.test(attrs), signer: /Signer</.test(line) }); attrs = ''; }
  }
  return out;
}
const owner = alice;
const built = {
  Stake: S.stakeIx({ owner, mint: MINT, tokenProgram: T22, amount: 5, tier: 1, id: 7 }),
  Claim: S.claimIx({ owner, id: 7 }),
  Unstake: S.unstakeIx({ owner, id: 7, mint: MINT, tokenProgram: T22 }),
  Fund: S.fundIx({ funder: owner, lamports: 1 }),
  Initialize: S.initializeIx({ admin: owner, mint: MINT, tokenProgram: T22 }),
  Admin: S.setTiersIx({ admin: owner, tiers: [{ days: 7, weightBps: 10000 }, { days: 14, weightBps: 15000 }, { days: 30, weightBps: 25000 }] }),
};
const expectKey = {
  owner, admin: owner, funder: owner, config: S.configAddress(), position: S.positionAddress(owner, 7), mint: MINT,
  owner_tokens: S.ataOf(owner, MINT, T22), vault: S.vaultAddress(MINT, T22), token_program: T22, system_program: SystemProgram.programId,
  program_data: PublicKey.findProgramAddressSync([PROGRAM.toBytes()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0],
};
for (const [struct, ix] of Object.entries(built)) {
  const want = accounts(struct);
  eq(ix.keys.length, want.length, `${struct}: account count`);
  want.forEach((a, i) => {
    const k = ix.keys[i];
    ok(k && k.pubkey.equals(expectKey[a.name]), `${struct}.${a.name}: address`);
    // the client may mark more writable than the struct (never fewer): the vault in Initialize is read-only on purpose
    ok(k && (k.isWritable === a.writable || (!a.writable && struct !== 'Initialize' && ['config'].includes(a.name))), `${struct}.${a.name}: writable ${k?.isWritable} vs ${a.writable}`);
    ok(k && k.isSigner === a.signer, `${struct}.${a.name}: signer`);
  });
  ok(ix.programId.equals(PROGRAM), `${struct}: program id`);
}
eq(Buffer.from(built.Stake.data).toString('hex'), S.DISCRIMINATORS.stake + '0500000000000000' + '01' + '0700000000000000', 'stake data: amount, tier, id');
eq(Buffer.from(built.Fund.data).toString('hex'), S.DISCRIMINATORS.fund + '0100000000000000', 'fund data');
eq(Buffer.from(built.Admin.data).toString('hex'), S.DISCRIMINATORS.set_tiers + '070000001027' + '0e000000983a' + '1e000000a861', 'set_tiers data: days u32, weight u16');
for (const bad of [{ days: 31, weightBps: 25000 }, { days: 0, weightBps: 10000 }, { days: 7, weightBps: 9999 }, { days: 7, weightBps: 50001 }]) {
  let threw = false; try { S.setTiersIx({ admin: owner, tiers: [bad, bad, bad] }); } catch { threw = true; }
  ok(threw, `setTiersIx refuses ${JSON.stringify(bad)}`);
}
eq(Number(LIB.match(/pub const MAX_DAYS: u32 = (\d+);/)[1]), S.MAX_DAYS, 'MAX_DAYS matches lib.rs');
const vaultLine = LIB.includes('require!(ctx.accounts.vault.key() == ata, StakeError::BadTokenAccount);');
ok(vaultLine, 'lib.rs: initialize requires the ATA vault');

// 4. the handler on a stubbed RPC
eq(units(1234500000n, 6), '1234.5', 'units'); eq(units(7n, 9), '0.000000007', 'units tiny'); eq(units(0n, 6), '0', 'units zero');
eq(pickCluster(null, {}), 'devnet', 'default devnet before a mainnet record'); eq(pickCluster(null, { mainnet: {} }), 'mainnet', 'mainnet once recorded');
await throwsCode(() => pickCluster('testnet'), 'cluster', 'bad cluster');
for (const bad of ['x', 'O0O0', '1'.repeat(60), alice.toBase58() + ' ']) await throwsCode(() => walletKey(bad), 'wallet', `bad wallet ${bad.slice(0, 8)}`);

const record = { devnet: { programId: PROGRAM.toBase58(), deployTx: 'D', initTx: 'I' } };
let calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const { method, params } = JSON.parse(init.body);
  calls.push({ url, method, params });
  const accountOf = (data) => ({ data: [data.toString('base64'), 'base64'], owner: PROGRAM.toBase58(), lamports: 1, executable: false });
  let result;
  if (method === 'getAccountInfo') result = params[0] === S.configAddress().toBase58() ? { context: { slot: 42 }, value: accountOf(cfg) } : { context: { slot: 42 }, value: null };
  else if (method === 'getProgramAccounts') {
    const who = params[1].filters.find((f) => f.memcmp).memcmp.bytes;
    result = [[S.positionAddress(alice, 1), pa], [S.positionAddress(bob, 9), pb]].filter(([, b]) => new PublicKey(b.subarray(8, 40)).toBase58() === who).map(([k, b]) => ({ pubkey: k.toBase58(), account: accountOf(b) }));
  }
  return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
};
const s = await summary({ cluster: 'devnet', record });
eq([s.deployed, s.testMint, s.totalStaked, s.positions, s.fundedSol, s.claimedSol, s.unclaimedSol, s.weightedStake, s.vault, s.slot],
  [true, true, '2000', 2, '3.5', '0.5', '3', '3500', S.vaultAddress(MINT, T22).toBase58(), 42], 'summary totals');
eq(s.tiers, [{ tier: 0, days: 7, weight: 1 }, { tier: 1, days: 14, weight: 1.5 }, { tier: 2, days: 30, weight: 2.5 }], 'summary tiers');
ok(!('wallet' in s), 'no wallet section without ?wallet');
ok(calls.every((x) => x.url === 'https://api.devnet.solana.com'), 'devnet reads go to devnet');
const sw = await summary({ cluster: 'devnet', record, wallet: bob.toBase58(), now: T0 + 8 * 86400 });
eq([sw.wallet.positions.length, sw.wallet.positions[0].id, sw.wallet.positions[0].days, sw.wallet.positions[0].weight, sw.wallet.positions[0].claimableSol, sw.wallet.positions[0].unlocked, sw.wallet.claimableSol, sw.wallet.staked],
  [1, '9', 90, 2.5, '2.5', false, '2.5', '1000'], 'bob\'s positions');
eq(sw.wallet.positions[0].unlock, new Date((T0 + 90 * 86400) * 1000).toISOString(), 'bob\'s unlock is his position\'s own, not the tier table\'s');
ok(Math.abs(sw.wallet.share - 2500 / 3500) < 1e-6, 'bob\'s share');
const swa = await summary({ cluster: 'devnet', record, wallet: alice.toBase58(), now: T0 + 8 * 86400 });
eq([swa.wallet.positions[0].unlocked, swa.wallet.positions[0].claimableSol], [true, '1'], 'alice unlocked after 7 days');
const none = await summary({ cluster: 'devnet', record, wallet: Keypair.generate().publicKey.toBase58() });
eq([none.wallet.positions.length, none.wallet.claimableSol, none.wallet.share], [0, '0', 0], 'a wallet with no positions');
eq((await summary({ cluster: 'mainnet', record })).deployed, false, 'mainnet not deployed');
const uninit = await summary({ cluster: 'devnet', record: { devnet: { programId: Keypair.generate().publicKey.toBase58() } } });
eq(uninit.deployed, false, 'a program without a config account');

// the HTTP handler
async function call(path, method = 'GET', payload, type = 'application/json') {
  const h = {}; let code = 0, body = '';
  await handler({ method, url: path, headers: { 'content-type': type }, body: payload }, { set statusCode(v) { code = v; }, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (b) => { body = b; } });
  return { code, h, j: JSON.parse(body) };
}
let r = await call('/api/stake/summary');
eq([r.code, r.j.ok, r.j.cluster, r.j.deployed], [200, true, 'devnet', false], 'handler: no record in an unbuilt module');
ok(/s-maxage=30/.test(r.h['cache-control']), 'handler: summary cached 30 s');
r = await call('/api/stake/summary', 'PUT'); eq([r.code, r.h.allow], [405, 'GET, POST'], 'handler: write methods refused');
const query = '/api/stake/summary?cluster=devnet';
const payload = { wallet: '11111111111111111111111111111111' };
for (const input of [payload, JSON.stringify(payload), Buffer.from(JSON.stringify(payload))]) {
  r = await call(query, 'POST', input);
  eq([r.code, r.h['cache-control'], r.j.cluster], [200, 'private, no-store', 'devnet'], 'handler: private wallet read');
}
for (const input of [null, '{', {wallet:'bad'}, {wallet:1}, { ...payload, sign: true }, ' '.repeat(300)]) {
  r = await call(query, 'POST', input);
  eq([r.code, r.h['cache-control']], [400, 'no-store'], 'handler: invalid lookup rejected without caching');
}
eq((await call(query, 'POST', payload, 'text/plain')).code, 415, 'handler: JSON only for wallet reads');
eq((await call(query + '&wallet=x', 'POST', payload)).code, 400, 'handler: ambiguous wallet rejected');
r = await call('/api/stake/summary?cluster=x'); eq([r.code, r.j.error], [400, 'cluster'], 'handler: bad cluster');
globalThis.fetch = async () => ({ ok: false, status: 500 });
const failing = await summary({ cluster: 'devnet', record }).catch((e) => e);
ok(failing instanceof StakeError && failing.code === 'rpc' && !/https?:/.test(failing.message), 'an RPC failure is a 502 that names no URL');
globalThis.fetch = realFetch;

// 5. the devnet faucet (web-src/stake-faucet.mjs): refusals before any key or chain read, and its drip
{
  process.env.CALM_SITE_ORIGIN = 'https://site.test';
  const { build } = await import('esbuild');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { pathToFileURL } = await import('node:url');
  const dir = mkdtempSync(join(tmpdir(), 'calm-stake-faucet-'));
  const fk = Keypair.generate();
  const rec = { devnet: { mint: MINT.toBase58(), tokenProgram: T22.toBase58(), testMint: true, faucet: fk.publicKey.toBase58() } };
  const load = async (tag, r) => {
    const out = join(dir, `f-${tag}.mjs`);
    await build({ entryPoints: [join(ROOT, 'web-src', 'stake-faucet.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', define: { __CALM_STAKE__: JSON.stringify(r) },
      banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
    return import(pathToFileURL(out).href);
  };
  const F = await load('a', rec);
  const post = async (h, { origin = 'https://site.test', body = { address: alice.toBase58() }, type = 'application/json', method = 'POST', ip = '1.1.1.1' } = {}) => {
    let code = 200, out = null; const headers = { 'content-type': type, 'x-forwarded-for': ip }; if (origin) headers.origin = origin;
    const res = { setHeader() {}, status(c) { code = c; return res; }, json(o) { out = o; return res; } };
    await h({ method, headers, body }, res);
    return { code, out };
  };
  let chainCalls = 0;
  globalThis.fetch = async () => { chainCalls++; throw new Error('no chain in this test'); };
  delete process.env.STAKE_FAUCET_KEY;
  eq((await post(F.default, { method: 'GET' })).code, 405, 'faucet: GET refused');
  eq((await post(F.default, { type: 'text/plain' })).code, 415, 'faucet: non-JSON refused');
  eq((await post(F.default, { origin: 'https://evil.example' })).code, 403, 'faucet: another origin refused');
  eq((await post(F.default, { origin: null })).code, 403, 'faucet: no origin refused');
  eq((await post(F.default)).out.error, 'the faucet is not set up.', 'faucet: no key, no drip');
  process.env.STAKE_FAUCET_KEY = JSON.stringify([...Keypair.generate().secretKey]);
  eq((await post(F.default)).code, 503, 'faucet: a key that is not the recorded faucet is refused');
  process.env.STAKE_FAUCET_KEY = JSON.stringify([...fk.secretKey]);
  eq((await post(F.default, { body: { address: 'nope' }, ip: '2.2.2.2' })).code, 400, 'faucet: bad address');
  eq((await post(F.default, { body: { address: alice.toBase58() + ' ' }, ip: '2.2.2.3' })).code, 400, 'faucet: non-canonical address');
  const ipHits = [];
  for (let i = 0; i < 4; i++) ipHits.push((await post(F.default, { body: { address: 'x' }, ip: '3.3.3.3' })).code);
  eq(ipHits, [400, 400, 400, 429], 'faucet: three tries per IP per ten minutes');
  eq(chainCalls, 0, 'faucet: no chain read before the checks pass');
  process.env.CALM_DEVNET_RPC_URL = 'http://127.0.0.1:1'; // a dead RPC: offline, and web3.js does not use the stubbed fetch
  const r2 = await post(F.default, { ip: '4.4.4.4' });
  delete process.env.CALM_DEVNET_RPC_URL;
  ok(r2.code === 502 && !JSON.stringify(r2.out).includes('http'), 'faucet: a chain failure is a plain 502');
  eq([r2.out.code, r2.out.error], ['rpc', 'the faucet could not reach devnet. try again in a minute.'], 'faucet: a chain failure has its code and message');
  // what a public tester sees when the faucet is empty or capped
  const now = 1_800_000_000_000, at = (h, sig, err = null) => ({ signature: sig, blockTime: now / 1000 - h * 3600, err });
  const many = (n, h) => Array.from({ length: n }, (_, i) => at(h, `s${i}`));
  const why = (o) => F.refusal({ lamports: 356_910_600, faucetSigs: [], userSigs: [], now, ...o });
  eq(why({}), null, 'faucet: a new wallet gets a drip');
  eq(why({ lamports: F.MIN_LAMPORTS }), null, 'faucet: the last affordable drip is given');
  eq(why({ lamports: F.MIN_LAMPORTS - 1 }), [503, 'empty', 'the faucet is out of devnet sol for now.'], 'faucet: empty says so');
  eq(why({ faucetSigs: many(F.DAILY_CAP, 1) }), [429, 'cap', 'the faucet is done for today. try tomorrow.'], 'faucet: the daily cap says so');
  eq(why({ faucetSigs: many(F.DAILY_CAP - 1, 1) }), null, 'faucet: one below the cap still gives');
  eq(why({ faucetSigs: many(F.DAILY_CAP, 25) }), null, 'faucet: yesterday\'s claims do not count');
  eq(why({ faucetSigs: [at(2, 'x')], userSigs: [at(2, 'x')] })?.[1], 'used', 'faucet: once a day per wallet');
  eq(why({ faucetSigs: [at(25, 'x')], userSigs: [at(25, 'x')] }), null, 'faucet: again after 24 hours');
  eq(why({ faucetSigs: [at(2, 'x', {})], userSigs: [at(2, 'x', {})] }), null, 'faucet: a failed transfer does not use up the day');
  // the handler itself against a fake devnet RPC
  {
    const { createServer } = await import('node:http');
    const chain = { balances: [356_910_600], sigs: [], userSigs: [], send: null, sent: 0 };
    const srv = createServer((req, res) => {
      let b = ''; req.on('data', (d) => { b += d; }).on('end', () => {
        const { id, method, params } = JSON.parse(b), ctx = (value) => ({ context: { slot: 1 }, value });
        const out = {
          getGenesisHash: () => 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
          getBalance: () => ctx(chain.balances.length > 1 ? chain.balances.shift() : chain.balances[0]),
          getSignaturesForAddress: () => (params[0] === fk.publicKey.toBase58() ? chain.sigs : chain.userSigs),
          getLatestBlockhash: () => ctx({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1000 }),
          getBlockHeight: () => 1, getSignatureStatuses: () => ctx([null]),
          sendTransaction: () => { chain.sent++; return chain.send; },
        }[method];
        const result = out ? out() : null;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id, ...(method === 'sendTransaction' && !chain.send ? { error: { code: -32002, message: 'Transaction simulation failed: custom program error: 0x1' } } : { result }) }));
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    process.env.CALM_DEVNET_RPC_URL = `http://127.0.0.1:${srv.address().port}`;
    const sigRow = (i) => ({ signature: `s${i}`, slot: 1, err: null, memo: null, blockTime: Math.floor(Date.now() / 1000) - 60 });
    const ask = async (set, ip) => { Object.assign(chain, { balances: [356_910_600], sigs: [], userSigs: [], send: null }, set); const r = await post(F.default, { ip }); return [r.code, r.out.code ?? r.out.ok, r.out]; };
    eq((await ask({ balances: [5_000_000] }, '6.0.0.1')).slice(0, 2), [503, 'empty'], 'handler: an empty faucet');
    eq((await ask({ sigs: Array.from({ length: F.DAILY_CAP }, (_, i) => sigRow(i)) }, '6.0.0.2')).slice(0, 2), [429, 'cap'], 'handler: a capped faucet');
    eq(chain.sent, 0, 'handler: neither sends anything');
    eq((await ask({ balances: [F.MIN_LAMPORTS, 4_000_000] }, '6.0.0.3')).slice(0, 2), [503, 'empty'], 'handler: losing the race for the last drip reads as empty');
    eq((await ask({}, '6.0.0.4')).slice(0, 2), [502, 'rpc'], 'handler: any other send failure is devnet\'s');
    const sig = '5'.repeat(88), realErr = console.error; console.error = () => {}; // web3.js logs its refused websocket
    const slow = await ask({ send: sig }, '6.0.0.5'); console.error = realErr;
    eq([slow[0], slow[1], slow[2].signature, slow[2].confirmed], [200, true, sig, false], 'handler: sent but unconfirmed is not reported as a failure');
    delete process.env.CALM_DEVNET_RPC_URL;
    srv.closeAllConnections(); srv.close();
  }
  const NoRec = await load('b', {});
  eq((await post(NoRec.default, { ip: '5.5.5.5' })).code, 503, 'faucet: no devnet record, no drip');
  const ixs = F.dripIxs({ faucet: fk.publicKey, user: alice, mint: MINT, tokenProgram: T22 });
  eq(ixs.length, 4, 'drip: budget, ATA, mint, SOL');
  ok(ixs[1].keys[1].pubkey.equals(S.ataOf(alice, MINT, T22)) && ixs[1].data[0] === 1, 'drip: idempotent ATA for the user');
  ok(ixs[2].programId.equals(T22) && ixs[2].data[0] === 7 && ixs[2].data.readBigUInt64LE(1) === 10_000n * ONE, 'drip: MintTo 10,000 test calm on Token-2022');
  ok(ixs[3].keys[1].pubkey.equals(alice) && ixs[3].data.readBigUInt64LE(4) === 3_000_000n, 'drip: 0.003 SOL to the user');
  const LOCK_RENT = 628_300, TX_FEE = 5_000, WALLET_MIN = 329_600; // devnet, measured 2026-12-21
  ok(F.DRIP_LAMPORTS >= 4 * (LOCK_RENT + 3 * TX_FEE) + WALLET_MIN, 'drip: covers four locks with a claim and an unstake each');
  eq(F.DAILY_CAP, 90, 'faucet: 90 drips a day');
  delete process.env.STAKE_FAUCET_KEY;
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
}

console.log(`stake: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
