import deployment from '../web/data/stake.json' with { type: 'json' };
import { isAddress } from './holder-core.mjs';
import { decimal } from './stake-values.mjs';
import { unlockCalendar } from './unlock-calendar.mjs';

const { devnet } = deployment;
export const DEMO_WALLET = 'J4VZ6momGcxRjS3smYzaiu6X3rDGJbCxccvejJq1vjFH';

export async function lookupWallet(wallet, signal = AbortSignal.timeout(15_000)) {
  if (!isAddress(wallet)) throw new Error('invalid public address');
  const response = await fetch('/api/stake/summary?cluster=devnet', {
    method: 'POST', cache: 'no-store', signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ wallet }),
  });
  if (!response.ok) throw new Error('devnet unavailable');
  return response.json();
}

function check(valid) {
  if (!valid) throw new TypeError('inconsistent devnet snapshot');
}

// Only a fresh network snapshot can mark a position ready. A countdown which
// reaches zero merely prompts another network read, even if the device clock jumps.
export function schedule(data, address) {
  check(data?.ok === true && data.cluster === 'devnet' && data.deployed === true &&
    data.testMint === true && data.decimals === 6 && data.program === devnet.programId &&
    data.config === devnet.config && data.vault === devnet.vault && data.mint === devnet.mint &&
    data.tokenProgram === devnet.tokenProgram && data.programSha256 === devnet.programSha256 &&
    Number.isSafeInteger(data.slot) && data.slot > 0);
  const wallet = data.wallet;
  check(isAddress(address) && wallet?.address === address && Array.isArray(wallet.positions));
  // Validate the clock, account keys, stored position terms and raw amounts,
  // including positions created under previous term tables.
  const calendar = unlockCalendar(wallet.positions, data.chainTime);
  const positions = [...wallet.positions].sort((a, b) => Date.parse(a.unlock) - Date.parse(b.unlock));
  let total = 0n, ready = 0n, rewards = 0n;
  for (const p of positions) {
    check(typeof p.claimableLamports === 'string' && /^(0|[1-9]\d{0,19})$/.test(p.claimableLamports));
    const units = BigInt(p.amountRaw);
    total += units;
    rewards += BigInt(p.claimableLamports);
    if (p.unlocked) ready += units;
  }
  check(total < 1n << 64n && rewards < 1n << 64n &&
    decimal(total, 6, false) === wallet.staked && decimal(rewards, 9, false) === wallet.claimableSol);
  const upcoming = positions.filter(p => !p.unlocked);
  return { address, slot: data.slot, positions, upcoming, total, ready, rewards, calendar,
    asOf: positions.length ? Date.parse(data.chainTime) : null };
}

/** The wait before the next try, in ms, after `failures` failed checks in a row: 5 s, doubling to a minute. */
export const retryDelay = (failures) => Math.min(60_000, 5000 * 2 ** Math.max(0, failures - 1));

/** A valid answer can still be an older one, from a node that is behind: the newer board stays. */
export const isOlder = (next, current) => Boolean(current) && next.address === current.address &&
  (next.slot < current.slot || Boolean(next.asOf && current.asOf && next.asOf < current.asOf));

export function countdown(ms) {
  if (ms <= 0) return 'checking devnet…';
  let seconds = Math.ceil(ms / 1000);
  const days = Math.floor(seconds / 86400);
  const hms = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  return (days ? days + 'd ' : '') + hms.map(x => String(x).padStart(2, '0')).join(':');
}

export function saveCalendar(ics) {
  if (!ics) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  link.download = 'calm-devnet-unlocks.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
