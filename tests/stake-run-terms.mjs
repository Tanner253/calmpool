// Offline only. Use synthetic receipts, no runner import, wallet files or RPC.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { checkBudget, checkDrip, checkSavedRun, runTerms, verifyProgram } from '../tools/stake-run-terms.mjs';

const legacy = runTerms(['--withdraw-ready']);
const current = runTerms(['--withdraw-ready', '--current']);
const start = '2026-12-21T19:45:11.000Z';

function receipts(days, drip, fund) {
  const log = {
    faucet: { verified: true, ownerLamportsDelta: drip, tokenDelta: '10000000000' },
    fund: { verified: true, amount: fund }, claim: { verified: true },
  };
  days.forEach((n, tier) => {
    log['stake' + tier] = {
      id: String(123456 + tier), tier, verified: true, days: n, start,
      unlock: new Date(Date.parse(start) + n * 86_400_000).toISOString(),
      amount: [100, 200, 240][tier], weightBps: [10000, 15000, 25000][tier],
      weightedRaw: ['100000000', '300000000', '600000000'][tier],
    };
  });
  return log;
}
const previous = () => receipts([7, 30, 90], 10_000_000, 3_600_000);
const latest = () => receipts([7, 14, 30], 3_000_000, 500_000);

test('only exact modes select fixed, separate wallet and report files', () => {
  assert.equal(legacy.keyFile, 'keys/stake-lab.devnet.json');
  assert.equal(legacy.reportFile, 'data/site-devnet/stake-browser-report.json');
  assert.notEqual(current.keyFile, legacy.keyFile);
  assert.notEqual(current.reportFile, legacy.reportFile);
  assert.deepEqual(runTerms(['--run', '--current']), { ...current, withdraw: false });
  assert.deepEqual(runTerms(['--run']), { ...legacy, withdraw: false });
  for (const args of [[], ['--current'], ['--run', '--withdraw-ready'], ['--run', '../fake'], ['--run', '--current', '--current']]) {
    assert.equal(runTerms(args), null);
  }
});

test('original and revised receipts keep their exact durations and weighted amounts', () => {
  checkSavedRun(legacy, previous());
  checkSavedRun(current, latest());
  assert.throws(() => checkSavedRun(current, previous()));
  assert.throws(() => checkSavedRun(legacy, latest()));
  const log = previous();
  log.stake1 = latest().stake1;
  assert.throws(() => checkSavedRun(legacy, log), /term/);
});

test('malformed or partial positions fail closed for withdrawals', () => {
  for (const patch of [{ unlock: start }, { start: 'invalid' }, { amount: 1 }, { tier: 2 },
    { weightBps: 10000 }, { weightedRaw: '0' }, { verified: false }, { id: '18446744073709551616' }]) {
    const log = previous();
    Object.assign(log.stake1, patch);
    assert.throws(() => checkSavedRun(legacy, log));
  }
  const intent = { stake0: { id: '1', signature: 'pending' } };
  checkSavedRun(runTerms(['--run', '--current']), intent);
  assert.throws(() => checkSavedRun(current, intent), /run the flow first/);
});

test('each run checks its original faucet amount, token receipt and funding value', () => {
  const log = latest();
  checkDrip(current, log.faucet);
  assert.throws(() => checkDrip(legacy, log.faucet));
  assert.throws(() => checkDrip(current, { ...log.faucet, tokenDelta: '0' }));
  log.fund.amount += 1;
  assert.throws(() => checkSavedRun(current, log), /funding/);
});

test('the 0.003 drip covers 3 positions, funding and all 8 fees while keeping wallet rent', () => {
  let balance = 3_000_000;
  for (let left = 3; left >= 0; --left) {
    checkBudget(current, balance, 329_600, 628_300, left);
    if (left) balance -= 628_300 + 5_000;
  }
  assert.equal(balance - current.fund - 5 * 5_000, 575_100);
  assert.throws(() => checkBudget(legacy, balance, 329_600, 628_300, 0));
  assert.throws(() => checkBudget(current, 3_000_000, 329_600, 800_000, 3));
  assert.throws(() => checkBudget(current, 500_001, 329_600, 628_300, 0));
  assert.throws(() => checkBudget(current, 3_000_000, 0, 0, 3));
});

test('the program size must identify the exact deployed bytes followed only by zeros', () => {
  const header = Buffer.alloc(45);
  header.writeBigUInt64LE(234n, 4);
  const file = Buffer.from([1, 2, 3, 4, 0]);
  const raw = Buffer.concat([header, file]);
  const padded = Buffer.concat([raw, Buffer.alloc(20)]);
  const hash = createHash('sha256').update(file).digest('hex');
  const old = { programSha256: hash, upgradeSlot: 234 };
  const record = { ...old, programSize: file.length };
  assert.equal(verifyProgram(raw, old), hash);
  assert.equal(verifyProgram(padded, record), hash);
  assert.throws(() => verifyProgram(padded, old), /program changed/);
  assert.throws(() => verifyProgram(padded, { ...record, upgradeSlot: 235 }), /slot/);
  for (const programSize of [0, -1, 1.5, '5', null, 4, 6, 26]) {
    assert.throws(() => verifyProgram(padded, { ...record, programSize }));
  }
  padded[padded.length - 1] = 1;
  assert.throws(() => verifyProgram(padded, record), /nonzero/);
  raw[45] = 99;
  assert.throws(() => verifyProgram(raw, record), /program changed/);
});
