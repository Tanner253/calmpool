// The original wallet has 7/30/90-day locks. Preserve its paths and terms for
// scheduled withdrawals. A second lab gets separate files and a smaller drip.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Skip the loader header. A reallocation may have left zero-filled space
// beyond the end of the executable, which is excluded from the file digest.
export function verifyProgram(programData, record) {
  const bytes = programData.subarray(45);
  const size = record.programSize === undefined ? bytes.length : record.programSize;
  assert(Number.isSafeInteger(size) && size > 0 && size <= bytes.length, 'unexpected program size');
  assert(bytes.subarray(size).every(byte => byte === 0), 'nonzero trailing program data');
  const hash = createHash('sha256').update(bytes.subarray(0, size)).digest('hex');
  assert.equal(hash, record.programSha256, 'devnet program changed, review the deployed code first');
  assert.equal(Number(programData.readBigUInt64LE(4)), record.upgradeSlot, 'unexpected program deployment slot');
  return hash;
}

export function runTerms(args) {
  const [mode, option] = args;
  if (!['--run', '--withdraw-ready'].includes(mode) ||
      !(args.length === 1 || (args.length === 2 && option === '--current'))) return null;
  const current = option === '--current';
  const suffix = current ? '-current' : '';
  const durations = current ? [7, 14, 30] : [7, 30, 90];
  return {
    current, withdraw: mode === '--withdraw-ready',
    keyFile: 'keys/stake-lab' + suffix + '.devnet.json',
    reportFile: 'data/site-devnet/stake-browser-report' + suffix + '.json',
    drip: current ? 3_000_000 : 10_000_000,
    fund: current ? 500_000 : 3_600_000,
    tiers: durations.map((days, tier) => ({
      tier, days, amount: [100, 200, 240][tier], bps: [10_000, 15_000, 25_000][tier],
    })),
  };
}

// Reserve 10,000 lamports per remaining transaction (twice the observed fee).
// Neither future rewards nor recovered position rent count as spendable now.
export function checkBudget(run, available, walletRent, positionRent, locksLeft) {
  for (const v of [available, walletRent, positionRent, locksLeft]) assert(Number.isSafeInteger(v) && v >= 0);
  assert(walletRent > 0 && positionRent > 0 && locksLeft <= run.tiers.length);
  const fees = 10_000 * (locksLeft + 2 + run.tiers.length); // stakes, fund, claim, withdrawals
  assert(available >= walletRent + locksLeft * positionRent + run.fund + fees,
    'insufficient test SOL for the deposit, remaining rent and fees');
}

export function checkDrip(run, receipt) {
  assert.equal(receipt.tokenDelta, '10000000000', 'expected 10,000 test tokens');
  assert.equal(receipt.ownerLamportsDelta, run.drip, 'unexpected faucet receipt for this run');
}

// A tier index can represent a different duration after the admin updates the
// table. Verify the recorded timestamps and weight independently of that table.
export function checkSavedRun(run, log) {
  if (run.withdraw) assert(log.fund?.verified && log.claim?.verified, 'run the flow first');
  if (log.faucet?.verified) checkDrip(run, log.faucet);
  if (log.fund) assert.equal(log.fund.amount, run.fund, 'unexpected funding amount for this run');
  for (const t of run.tiers) {
    const entry = log['stake' + t.tier];
    if (run.withdraw) assert(entry?.verified, 'missing verified position receipt');
    if (!entry?.verified) continue; // a saved intent awaiting its receipt
    assert.equal(entry.tier, t.tier);
    assert.equal(entry.amount, t.amount);
    assert.equal(entry.weightBps, t.bps);
    assert.equal(entry.weightedRaw, String(BigInt(t.amount) * 1_000_000n * BigInt(t.bps) / 10_000n));
    assert.equal(entry.days, t.days, 'unexpected term for this run');
    assert.equal(Date.parse(entry.unlock) - Date.parse(entry.start), t.days * 86_400_000, 'invalid recorded lock duration');
    assert(typeof entry.id === 'string' && /^\d{1,20}$/.test(entry.id) && BigInt(entry.id) < (1n << 64n));
  }
}
