// Independent examples for the default calm-stake tiers. Each row assumes
// the same other positions and a fresh accumulator, with one SOL deposit.
// See stake/programs/calm-stake/src/lib.rs (stake, fund, claimable).
const PRECISION = 10n ** 18n;
const BPS = 10_000n;
const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;
const CALM_DECIMALS = 6;
const SOL_DECIMALS = 9;
export const LOCK_TIERS = Object.freeze([
  Object.freeze({ days: 7, weightBps: 10_000, multiplier: '1×' }),
  Object.freeze({ days: 14, weightBps: 15_000, multiplier: '1.5×' }),
  Object.freeze({ days: 30, weightBps: 25_000, multiplier: '2.5×' }),
]);

// The input never passes through a floating point conversion.
export function readUnits(input, decimals, max, key, errors) {
  const s = typeof input === 'string' ? input.trim() : '';
  if (!s) {
    errors[key] = 'enter an amount.';
  } else if (s.length > 64 || !/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/.test(s)) {
    errors[key] = 'use a non-negative decimal number.';
  } else {
    const [whole, fraction = ''] = s.replaceAll(',', '').split('.');
    if (fraction.length > decimals) {
      errors[key] = 'use up to ' + decimals + ' decimal places.';
    } else {
      const units = BigInt(whole + fraction.padEnd(decimals, '0'));
      if (units <= max) return units;
      errors[key] = 'this amount is too large.';
    }
  }
}

export function formatUnits(units, decimals) {
  const scale = 10n ** BigInt(decimals);
  const whole = (units / scale).toLocaleString('en-US');
  const fraction = String(units % scale).padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? whole + '.' + fraction : whole;
}

export function formatShare(weight, total) {
  if (weight === total) return '100%';
  const bps = (weight * BPS + total / 2n) / total;
  if (bps === 0n) return '<0.01%';
  if (bps === BPS) return '>99.99%';
  return formatUnits(bps, 2) + '%';
}

/**
 * Decimal strings in CALM received by the vault, weighted CALM already
 * in other positions (excluding this one), and SOL to distribute.
 * Zero funding means no deposit. Each reward is in whole lamports.
 */
export function previewLocks(input) {
  const errors = {};
  const amountUnits = readUnits(input?.amount, CALM_DECIMALS, U64_MAX, 'amount', errors);
  const otherUnits = readUnits(input?.others, CALM_DECIMALS, U128_MAX, 'others', errors);
  const fundingLamports = readUnits(input?.funding, SOL_DECIMALS, U64_MAX, 'funding', errors);
  if (amountUnits === 0n) errors.amount = 'lock at least 0.000001 calm.';
  if (Object.keys(errors).length) return { ok: false, errors };

  const rows = [];
  for (const tier of LOCK_TIERS) {
    const weightedUnits = amountUnits * BigInt(tier.weightBps) / BPS;
    const totalWeightedUnits = otherUnits + weightedUnits;
    if (totalWeightedUnits > U128_MAX) return { ok: false, errors: { others: 'total weight is too large.' } };
    // The program floors once at funding and again at claim time.
    const perWeight = fundingLamports * PRECISION / totalWeightedUnits;
    const rewardLamports = weightedUnits * perWeight / PRECISION;
    rows.push({
      ...tier, weightedUnits, totalWeightedUnits, rewardLamports,
      weighted: formatUnits(weightedUnits, CALM_DECIMALS),
      share: formatShare(weightedUnits, totalWeightedUnits),
      reward: formatUnits(rewardLamports, SOL_DECIMALS),
    });
  }
  return { ok: true, amountUnits, otherUnits, fundingLamports, rows };
}
