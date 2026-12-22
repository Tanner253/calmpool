import { $, el, svgEl } from './ui.mjs';
import { isAddress, calm, sol } from './holder-core.mjs';
import { DEMO_WALLET, schedule, lookupWallet, countdown, saveCalendar, retryDelay, isOlder } from './unlocks-core.mjs';
import { focusKeeper } from './focus.mjs';

const get = key => $('ut-' + key);
const put = (key, value) => { get(key).textContent = value; };
const short = s => s.slice(0, 5) + '…' + s.slice(-5);
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const day = 86400000;
let utc = false, reading = null, current = null, started = 0, wallTime = 0;
let target = null, failures = 0, nextTry = 0; // what is being watched, failed checks in a row, no check before this
const keepFocus = focusKeeper(get('board'));
const notice = value => { if (get('message').textContent !== value) put('message', value); get('message').hidden = !value; };

for (let i = 0; i < 60; i++) {
  get('ticks').append(svgEl('path', { d: i % 5 ? 'M0 -50v3' : 'M0 -51v8', transform: 'rotate(' + i * 6 + ')',
    stroke: i % 5 ? '#5888a0' : '#bcf1e9', 'stroke-width': i % 5 ? 1 : 1.6 }));
}

function format(value, clock = false) {
  const options = clock ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }
    : { year: 'numeric', month: 'short', day: 'numeric' };
  if (utc) options.timeZone = 'UTC';
  return new Date(value).toLocaleString('en-US', options).toLowerCase();
}

function scaleFor(days) {
  const max = days <= 30 ? 30 : Math.ceil(days / 7) * 7;
  const marks = max === 30 ? [0, 7, 14, 30] : [0, Math.round(max / 3), Math.round(max * 2 / 3), max];
  get('scale').replaceChildren();
  for (const mark of marks) {
    const label = el('span', '', mark ? mark + 'd' : 'now');
    label.style.left = 100 * mark / max + '%';
    get('scale').append(label);
  }
  return max;
}

function positionRow(p, max, open) {
  const detail = el('details', 'ut-lock glass');
  detail.dataset.position = p.position;
  detail.open = open;
  const head = el('summary', 'ut-grid');
  const amount = el('strong', 'ut-amt', calm(BigInt(p.amountRaw)));
  const term = el('span', 'ut-term', p.days + (p.days === 1 ? ' day' : ' days'));
  const bar = el('span', 'ut-bar');
  const fill = el('i');
  const remaining = Date.parse(p.unlock) - current.asOf;
  fill.style.width = Math.max(0, remaining * 100 / (max * day)) + '%';
  bar.append(fill);
  bar.setAttribute('aria-hidden', 'true');
  const due = el('time', 'ut-due');
  due.dateTime = p.unlock;
  due.append(el('b', '', p.unlocked ? 'ready to unstake' : format(p.unlock)), el('span', '', format(p.unlock, true)));
  const toggle = el('span', 'ut-expand', '+');
  toggle.setAttribute('aria-hidden', 'true');
  head.append(amount, term, bar, due, toggle);
  const body = el('div', 'ut-info');
  const line = (key, value) => {
    const item = el('div');
    item.append(el('span', '', key), el('b', '', value));
    body.append(item);
  };
  line('opened', format(p.start) + ' · ' + format(p.start, true));
  line('unlocks', format(p.unlock) + ' · ' + format(p.unlock, true));
  line('claimable test sol', sol(BigInt(p.claimableLamports)));
  const link = el('a', '', 'view position ↗');
  link.href = 'https://explorer.solana.com/address/' + p.position + '?cluster=devnet';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  body.append(link);
  detail.append(head, body);
  return detail;
}

function dates() {
  get('utc').setAttribute('aria-pressed', String(utc));
  get('local').setAttribute('aria-pressed', String(!utc));
  put('zone', utc ? 'utc · coordinated universal time' : 'local time · ' + zone.replaceAll('_', ' '));
  const next = current.upcoming[0];
  put('upcoming', next ? calm(BigInt(next.amountRaw)) + ' test $calm · ' + format(next.unlock) : 'withdraw on the staking page');
  const open = new Set([...get('items').querySelectorAll('details[open]')].map(item => item.dataset.position));
  const max = scaleFor(next ? Math.ceil((Date.parse(current.upcoming.at(-1).unlock) - current.asOf) / day) : 0);
  get('items').replaceChildren(...current.positions.map(p => positionRow(p, max, open.has(p.position))));
  keepFocus();
}

function paint() {
  const { address, slot, positions, upcoming, total, ready, rewards } = current;
  const empty = positions.length === 0;
  put('type', address === DEMO_WALLET ? 'public test wallet' : 'devnet wallet');
  put('key', short(address));
  get('key').title = address;
  put('stamp', 'devnet · slot ' + slot.toLocaleString('en-US'));
  get('empty').hidden = !empty;
  for (const name of ['overview', 'controls', 'guide', 'items', 'help']) get(name).hidden = empty;
  get('board').hidden = false;
  get('calendar').hidden = !upcoming.length;
  if (empty) { get('items').replaceChildren(); return; }
  put('total', calm(total));
  put('count', positions.length + (positions.length === 1 ? ' position' : ' positions') + ' · ' + calm(ready) + ' ready to unstake');
  put('rewards', sol(rewards));
  put('caption', upcoming.length ? 'next unlock in' : 'all locks have ended');
  dates();
  if (!upcoming.length) put('time', 'ready to unstake');
  else tick();
}

function resetBoard() {
  current = null;
  get('board').classList.remove('ut-stale');
  get('board').hidden = true;
  get('saved').hidden = true;
  get('items').replaceChildren();
  get('key').removeAttribute('title');
  for (const key of ['key', 'time', 'upcoming', 'total', 'count', 'rewards', 'stamp']) put(key, '');
}

function cancel() {
  reading?.abort();
  reading = target = null;
  failures = nextTry = 0;
  resetBoard();
  notice('');
  get('submit').disabled = get('refresh').disabled = false;
  get('clear').hidden = !get('address').value;
}

// A failed check never takes away what the last good one verified: the board stays, says when it was
// checked, and the page tries again by itself. Only another address clears it.
async function show(address, automatic = false) {
  if (!automatic && current?.address !== address) cancel();
  if (!isAddress(address)) {
    notice('enter a valid public solana address. nothing was sent.');
    return;
  }
  reading?.abort();
  target = address;
  const request = new AbortController();
  reading = request;
  const timer = setTimeout(() => request.abort(), 15_000);
  if (!automatic) {
    get('submit').disabled = get('refresh').disabled = true;
    notice('checking devnet…');
  }
  try {
    const data = await lookupWallet(address, request.signal);
    if (request !== reading) return;
    const next = schedule(data, address);
    if (isOlder(next, current)) {
      nextTry = performance.now() + retryDelay(1);
      if (!failures) notice('');
      return;
    }
    current = next;
    failures = nextTry = 0;
    // Elapsed time is a visual estimate only. Never use it to authorize an action.
    started = performance.now();
    wallTime = Date.now();
    get('board').classList.remove('ut-stale');
    notice('');
    paint();
  } catch {
    if (reading !== request) return;
    failures++;
    nextTry = performance.now() + retryDelay(failures);
    if (current) {
      get('board').classList.add('ut-stale');
      put('stamp', 'last checked ' + format(wallTime, true));
      notice('devnet is not answering. this is your schedule from the last good check, and the page keeps trying.');
    } else notice('could not verify the schedule on devnet. check the address. the page keeps trying.');
  } finally {
    clearTimeout(timer);
    if (reading === request) {
      reading = null;
      get('submit').disabled = get('refresh').disabled = false;
      if (!automatic) keepFocus();
    }
  }
}

function tick() {
  if (document.hidden) return;
  const due = !reading && performance.now() >= nextTry;
  if (!current) { if (target && failures && due) show(target, true); return; }
  const elapsed = performance.now() - started;
  const now = current.asOf + elapsed;
  const next = current.upcoming[0];
  const remaining = next && Date.parse(next.unlock) - now;
  if (next) {
    put('time', countdown(remaining));
    get('hand').setAttribute('transform', 'rotate(' + (Math.floor(now / 1000) % 60) * 6 + ')');
  }
  // Recheck after a sleeping tab, and as soon as the next unlock is estimated.
  // Debounce near the boundary when the cluster clock lags behind real time.
  const drift = Math.abs(Date.now() - wallTime - elapsed);
  if (due && (failures || elapsed >= 60000 || drift > 3000 || (remaining <= 0 && elapsed >= 2000))) {
    show(current.address, true);
  }
}

get('form').onsubmit = e => { e.preventDefault(); show(get('address').value.trim()); };
get('address').oninput = cancel;
get('clear').onclick = () => { get('address').value = ''; cancel(); get('address').focus(); };
get('demo').onclick = () => { get('address').value = ''; show(DEMO_WALLET); };
get('refresh').onclick = () => { if (current) show(current.address); };
get('utc').onclick = () => { utc = true; dates(); };
get('local').onclick = () => { utc = false; dates(); };
get('calendar').onclick = () => {
  if (!current?.calendar) return;
  saveCalendar(current.calendar);
  put('saved', 'import the .ics file to add reminders for ' + (current.address === DEMO_WALLET ? 'the public test wallet' : 'this wallet') +
    '. the file leaves out addresses and amounts. your calendar controls notifications.');
  get('saved').hidden = false;
};
document.addEventListener('visibilitychange', tick);
setInterval(tick, 1000);
show(DEMO_WALLET);
