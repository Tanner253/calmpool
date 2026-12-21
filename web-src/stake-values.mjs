// Base units stay integers through review. Grouped thousands are optional.
export function toUnits(value, decimals) {
  const text = String(value ?? '').trim();
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 || text.length > 64 ||
      !/^(?:(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]*)?|\.[0-9]+)$/.test(text)) return null;
  const [whole, fraction = ''] = text.replaceAll(',', '').split('.');
  if (fraction.length > decimals) return null;
  const units = BigInt((whole || '0') + fraction.padEnd(decimals, '0'));
  return units > 0n && units < (1n << 64n) ? units : null;
}

export function decimal(units, decimals, grouped = true) {
  const raw = BigInt(units);
  const base = 10n ** BigInt(decimals);
  const integer = grouped ? (raw / base).toLocaleString('en-US') : String(raw / base);
  const fraction = String(raw % base).padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? integer + '.' + fraction : integer;
}

export function tiersOf(tiers) {
  if (!Array.isArray(tiers) || tiers.length !== 3) throw new Error('could not read the lock terms. refresh to retry.');
  return tiers.map((t, i) => {
    const weightBps = t.weightBps ?? Math.round(t.weight * 10000);
    if (t.tier !== i || !Number.isSafeInteger(t.days) || t.days < 1 || t.days > 3650 ||
        !Number.isSafeInteger(weightBps) || weightBps < 10000 || weightBps > 50000 ||
        weightBps / 10000 !== t.weight) throw new Error('unrecognized lock terms. refresh to retry.');
    return { tier: i, days: t.days, weight: t.weight, weightBps };
  });
}

/** The faucet's refusals in plain words, with what to do next. The API's own wording is the key. */
export function faucetHelp(error) {
  const e = String(error || '').toLowerCase();
  if (/already used/.test(e)) return 'this wallet already got its test tokens today. it can ask again 24 hours after the last time.';
  if (/done for today/.test(e)) return "today's free test tokens are all gone. come back tomorrow, or try the calculator, which needs no wallet.";
  if (/out of devnet sol|not set up|no devnet test coin/.test(e)) return 'the faucet is empty right now. nothing is wrong with your wallet. check back later, or try the calculator, which needs no wallet.';
  if (/slow down/.test(e)) return 'too many tries in a row. wait ten minutes, then ask again.';
  return 'the faucet is not answering. nothing was sent. try again in a minute.';
}

export function stakeShare(amount, tier, poolWeight, walletWeight = 0n) {
  const weight = amount * BigInt(tier.weightBps) / 10000n;
  const total = poolWeight + weight;
  const ratio = (n) => Number(n * 100000000n / total) / 100000000;
  return { weight, position: ratio(weight), wallet: ratio(walletWeight + weight) };
}
