// Synthetic /api/stake/summary snapshots. All fetches are intercepted locally.
import assert from 'node:assert/strict';
import test from 'node:test';
import { base58 } from '../client/state.mjs';
import { countdown, lookupWallet, schedule } from '../web-src/unlocks-core.mjs';
import deployment from '../web/data/stake.json' with { type: 'json' };

const dev = deployment.devnet;
const key = n => base58(new Uint8Array(32).fill(n));
const address = key(1);
const chainTime = '2026-12-28T23:15:06.000Z';

function snapshot() {
  const lock = (days, amountRaw, claimableLamports) => {
    const start = days === 90 ? '2026-12-19T21:03:21.000Z' : '2026-12-21T23:15:06.000Z';
    const unlock = new Date(Date.parse(start) + days * 86_400_000).toISOString();
    return { position: key(days), days, amountRaw, claimableLamports, start, unlock, unlocked: days === 7 };
  };
  return {
    ok: true, cluster: 'devnet', deployed: true, testMint: dev.testMint, decimals: 6,
    program: dev.programId, programSha256: dev.programSha256, config: dev.config, vault: dev.vault,
    mint: dev.mint, tokenProgram: dev.tokenProgram, slot: dev.upgradeSlot + 100, chainTime,
    wallet: {
      address, staked: '540.000001', claimableSol: '0.000057376',
      positions: [lock(90, '40000000', '1'), lock(30, '200000000', '0'),
        lock(7, '100000001', '50000'), lock(14, '200000000', '7375')],
    },
  };
}

test('sorts current and legacy locks, sums raw units and exports only upcoming events', () => {
  const data = snapshot();
  const result = schedule(data, address);
  assert.equal(result.address, address);
  assert.equal(result.slot, data.slot);
  assert.equal(result.asOf, Date.parse(chainTime));
  assert.deepEqual(result.positions.map(p => p.days), [7, 14, 30, 90]);
  assert.deepEqual(result.upcoming.map(p => p.days), [14, 30, 90]);
  assert.deepEqual(data.wallet.positions.map(p => p.days), [90, 30, 7, 14]);
  assert.equal(result.total, 540000001n);
  assert.equal(result.ready, 100000001n);
  assert.equal(result.rewards, 57376n);
  assert.deepEqual([...result.calendar.matchAll(/^SUMMARY:(\d+)-day/gm)].map(m => m[1]), ['14', '30', '90']);
  for (const id of [address, ...result.positions.map(p => p.position)]) assert(!result.calendar.includes(id));
});

test('an empty wallet has no chain clock, balance or events', () => {
  const data = snapshot();
  delete data.chainTime;
  data.wallet = { address, positions: [], staked: '0', claimableSol: '0' };
  assert.deepEqual(schedule(data, address), {
    address, slot: data.slot, positions: [], upcoming: [], total: 0n, ready: 0n, rewards: 0n,
    calendar: '', asOf: null,
  });
});

test('rejects a different wallet, deployment drift, missing confirmation or invalid slot', () => {
  const data = snapshot();
  assert.throws(() => schedule(data, key(2)), TypeError);
  for (const [field, value] of Object.entries({
    ok: false, deployed: false, cluster: 'mainnet', testMint: false, decimals: 9, program: key(2),
    programSha256: '0'.repeat(64), mint: key(3), config: key(4), vault: key(5), tokenProgram: key(6),
    slot: 0, wallet: null,
  })) assert.throws(() => schedule({ ...data, [field]: value }, address), TypeError, field);
});

test('rejects stale totals, duplicate positions and malformed lamports', () => {
  const data = snapshot();
  for (const delta of [{ staked: '540' }, { claimableSol: '0.000057375' }, { positions: [] }]) {
    assert.throws(() => schedule({ ...data, wallet: { ...data.wallet, ...delta } }, address), TypeError);
  }
  for (const value of ['01', '-1', 1, '1e0', '18446744073709551616']) {
    const row = snapshot();
    row.wallet.positions[0].claimableLamports = value;
    assert.throws(() => schedule(row, address), TypeError);
  }
  data.wallet.positions[1].position = data.wallet.positions[0].position;
  assert.throws(() => schedule(data, address), TypeError);
});

test('only the network clock and matching flags can mark a lock ready', () => {
  const data = snapshot();
  const atUnlock = data.wallet.positions.find(p => p.days === 7);
  data.chainTime = '2026-12-28T23:15:05.000Z';
  assert.throws(() => schedule(data, address), TypeError);
  atUnlock.unlocked = false;
  assert.equal(schedule(data, address).ready, 0n);
  data.chainTime = chainTime;
  assert.throws(() => schedule(data, address), TypeError);
  atUnlock.unlocked = true;
  assert.equal(schedule(data, address).ready, 100000001n);
  delete data.chainTime;
  assert.throws(() => schedule(data, address), TypeError);
});

test('countdown rounds up, rolls over and requests a fresh read at zero', () => {
  assert.equal(countdown(90061000), '1d 01:01:01');
  assert.equal(countdown(86399999), '1d 00:00:00');
  assert.equal(countdown(1), '00:00:01');
  assert.equal(countdown(0), 'checking devnet…');
  assert.equal(countdown(-1000), 'checking devnet…');
});

test('lookup sends just the public address in an uncached devnet POST body', async t => {
  const data = snapshot();
  const signal = new AbortController().signal;
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(data));
  assert.deepEqual(await lookupWallet(address, signal), data);
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, '/api/stake/summary?cluster=devnet');
  assert(!url.includes(address));
  assert.equal(options.method, 'POST');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.signal, signal);
  assert.equal(new Headers(options.headers).get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(options.body), { wallet: address });
});

test('invalid addresses fail before fetch, and a failed lookup never returns stale data', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(snapshot(), { status: 503 }));
  for (const value of [null, '', '1'.repeat(31), '0'.repeat(44), address + '?cluster=mainnet', [address]]) {
    await assert.rejects(lookupWallet(value), /invalid public address/);
  }
  assert.equal(request.mock.callCount(), 0);
  await assert.rejects(lookupWallet(address), /devnet unavailable/);
  assert.equal(request.mock.callCount(), 1);
});
