// Read-only holder tools. Wallet balances are mainnet units. The planner
// performs a separate hypothetical calculation and never constructs instructions.
import { LOCK_TIERS, readUnits, formatShare, formatUnits } from './lock-preview.mjs';

export const MINT = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump';
const TOKEN = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ONE = 1_000_000n;
const U64 = (1n << 64n) - 1n;
const U128 = (1n << 128n) - 1n;
const SCALE = 10n ** 18n;
export const calm = (units) => formatUnits(units, 6);
export const sol = (units) => formatUnits(units, 9);

export function isAddress(s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return false;
  let n = 0n;
  for (const char of s) {
    const d = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(char);
    if (d < 0) return false;
    n = n * 58n + BigInt(d);
  }
  let bytes = s.match(/^1*/)[0].length;
  while (n) { bytes++; n >>= 8n; }
  return bytes === 32;
}

export function minimumFrom(data) {
  const count = data?.rules?.minHold;
  if (data?.ok !== true || data.rules?.mint !== MINT || !Number.isSafeInteger(count) || count < 1 || BigInt(count) * ONE > U64) {
    throw new Error('arena rules unavailable');
  }
  return BigInt(count) * ONE;
}

export function walletBalance(address, response) {
  const value = response?.result?.value;
  const slot = response?.result?.context?.slot;
  if (!isAddress(address) || !Array.isArray(value) || response.error || !Number.isSafeInteger(slot) || slot <= 0) {
    throw new Error('balance unavailable');
  }
  const accounts = new Set();
  let balance = 0n;
  for (const row of value) {
    const { pubkey, account } = row || {};
    const parsed = account?.data?.parsed;
    const info = parsed?.info, token = info?.tokenAmount;
    if (!isAddress(pubkey) || accounts.has(pubkey) || account?.owner !== TOKEN ||
        parsed?.type !== 'account' || info?.owner !== address || info.mint !== MINT ||
        token?.decimals !== 6 || typeof token.amount !== 'string' || !/^\d{1,20}$/.test(token.amount)) {
      throw new Error('unexpected token account');
    }
    accounts.add(pubkey);
    balance += BigInt(token.amount);
    if (balance > U64) throw new Error('invalid amount');
  }
  return { balance, slot };
}

// The three rows are simultaneous positions in one pool. Apply the program's
// floors per position, including the individual fractional-weight remainders.
export function planLocks({ balance, keep, funding, others, mode = 'split' }) {
  const errors = {};
  const held = readUnits(balance, 6, U64, 'balance', errors);
  const reserve = readUnits(keep, 6, U64, 'keep', errors);
  const other = readUnits(others, 6, U128, 'others', errors);
  const deposit = readUnits(funding, 9, U64, 'funding', errors);
  if (reserve > held) errors.keep = 'keep no more than the balance above.';
  if (!['split', '7', '14', '30'].includes(mode)) throw new Error('unknown split');
  if (Object.keys(errors).length) return { ok: false, errors };
  const amount = held - reserve;
  const rows = LOCK_TIERS.map((tier, i) => {
    // Put any indivisible base units into the shortest locks first.
    const units = mode === 'split' ? amount / 3n + (BigInt(i) < amount % 3n ? 1n : 0n)
      : String(tier.days) === mode ? amount : 0n;
    return { ...tier, units, weight: units * BigInt(tier.weightBps) / 10_000n };
  });
  const weight = rows.reduce((sum, r) => sum + r.weight, 0n);
  const total = weight + other;
  if (total > U128) return { ok: false, errors: { others: 'combined weight is too large.' } };
  const perWeight = total ? deposit * SCALE / total : 0n;
  let reward = 0n;
  for (const r of rows) {
    r.reward = r.weight * perWeight / SCALE;
    reward += r.reward;
  }
  return { ok: true, held, reserve, amount, weight, reward, rows, deposit, share: weight ? formatShare(weight, total) : '0%' };
}
