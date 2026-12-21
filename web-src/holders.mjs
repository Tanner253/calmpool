import { $, el } from './ui.mjs';
import { startDiscovery, walletsFor, onWalletsChanged } from '../site-src/standard.mjs';
import { MINT, calm, sol, isAddress, minimumFrom, walletBalance, planLocks } from './holder-core.mjs';

const get = id => $('hd-' + id);
const put = (id, text) => { get(id).textContent = text; };
const network = 'solana:mainnet';
const fields = ['balance', 'keep', 'others', 'funding'];
const modes = [...get('choice').querySelectorAll('button')];
const percent = (n, d) => d ? Math.min(100, Number(n * 10000n / d) / 100) + '%' : '0%';
let snapshot = null, minimum = null, example = false, mode = 'split';
let reading = 0, rulesRequest = 0, connected = null;

function renderPlan() {
  const values = Object.fromEntries(fields.map(k => [k, get(k).value]));
  const plan = planLocks({ ...values, mode });
  for (const k of fields) {
    const message = plan.errors?.[k] || '';
    get(k).setAttribute('aria-invalid', String(Boolean(message)));
    put(k + '-error', message);
  }
  put('balance-label', snapshot ? 'checked balance' : 'example balance');
  put('mode', snapshot ? 'wallet snapshot' : 'example balance');
  get('balance').readOnly = !!snapshot;
  get('reserve').disabled = !minimum;
  for (const b of modes) b.setAttribute('aria-pressed', String(mode === b.dataset.mode));
  get('rows').replaceChildren();
  const bars = get('bar').children;
  for (const bar of bars) bar.style.width = '0%';
  if (!plan.ok) {
    for (const k of ['locked', 'free', 'weight', 'share', 'reward']) put(k, '—');
    put('explain', 'check the highlighted amounts to see the breakdown.');
    put('cushion', '');
    return;
  }
  const { amount, held, reserve, rows, weight, reward, share } = plan;
  put('cushion', !minimum ? 'arena minimum unavailable.' :
    reserve < minimum ? calm(minimum - reserve) + ' $calm below the arena minimum.' :
    reserve === minimum ? 'exactly the current arena minimum.' :
    calm(reserve - minimum) + ' $calm above the arena minimum.');
  get('cushion').classList.toggle('hd-warn', !!minimum && reserve < minimum);
  put('locked', calm(amount) + ' $calm');
  put('free', calm(reserve) + ' unlocked');
  put('weight', calm(weight) + ' weighted');
  bars[0].style.width = percent(reserve, held);
  for (const [i, row] of rows.entries()) {
    bars[i + 1].style.width = percent(row.units, held);
    const tr = el('tr');
    const label = el('th', '', row.days + ' days');
    label.scope = 'row';
    label.append(el('span', '', row.multiplier));
    tr.classList.toggle('hd-empty', row.units === 0n);
    tr.append(label, el('td', '', calm(row.units)), el('td', '', calm(row.weight)), el('td', '', sol(row.reward)));
    get('rows').append(tr);
  }
  put('share', share);
  put('reward', sol(reward) + ' sol');
  put('explain', !amount ? 'all tokens stay unlocked in this plan.' :
    'one hypothetical deposit while the planned locks are active. each position rounds down to whole lamports. actual rewards depend on funding and pool weight.');
}

function reserveMinimum() {
  const available = planLocks({ balance: get('balance').value, keep: '0', others: '0', funding: '0' });
  if (minimum && available.ok) get('keep').value = calm(minimum < available.held ? minimum : available.held);
  renderPlan();
}

function resetPlan() {
  get('balance').value = snapshot ? calm(snapshot.balance) : '250,000';
  get('keep').value = minimum ? '0' : snapshot ? calm(snapshot.balance) : '100,000';
  get('others').value = '750,000';
  get('funding').value = '1';
  mode = 'split';
  reserveMinimum();
}

function showCheck() {
  const amount = snapshot?.balance ?? (example ? 250_000_000_000n : null);
  put('total', amount == null ? '—' : calm(amount) + ' $calm');
  put('slot', snapshot ? 'checked at slot ' + snapshot.slot.toLocaleString('en-US') : example ? 'example only' : '');
  get('status').setAttribute('aria-busy', String(!minimum && get('retry').hidden));
  put('check', snapshot ? 'refresh balance' : 'check balance');
  get('clear').hidden = !example && !get('address').value && !connected;
  get('progress').style.width = minimum && amount != null ? percent(amount, minimum) : '0%';
  put('result', amount == null ? 'enter an address' : (example ? 'example · ' : '') +
    (!minimum ? 'minimum unavailable' : amount >= minimum ? 'meets the minimum' : calm(minimum - amount) + ' $calm short'));
  put('minimum', minimum ? calm(minimum) + ' required' : '—');
}

async function json(url, options) {
  const res = await fetch(url, { ...options, cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('request failed');
  return res.json();
}

async function rules() {
  const id = ++rulesRequest;
  minimum = null;
  get('retry').hidden = true;
  showCheck();
  renderPlan();
  put('minimum', 'reading rules…');
  try {
    const value = minimumFrom(await json('/api/gt/bounty'));
    if (id !== rulesRequest) return;
    minimum = value;
  } catch {
    if (id !== rulesRequest) return;
    get('retry').hidden = false;
  }
  showCheck();
  renderPlan();
}

function rpc(method, params) {
  return json('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
}

function invalidate() {
  reading++;
  get('check').disabled = false;
  get('connect').disabled = false;
  get('wallets').hidden = true;
  put('message', '');
  const hadSnapshot = !!snapshot;
  snapshot = null;
  example = false;
  showCheck();
  if (hadSnapshot) resetPlan();
}

async function check() {
  const address = get('address').value.trim();
  invalidate();
  if (!isAddress(address)) {
    put('message', 'enter a valid solana public address. nothing was sent.');
    return;
  }
  const id = reading;
  get('check').disabled = true;
  put('message', 'reading mainnet balance…');
  const refreshRules = rules();
  try {
    const genesis = await rpc('getGenesisHash', []);
    if (id !== reading) return;
    if (genesis.error || genesis.result !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw new Error('network');
    const data = await rpc('getTokenAccountsByOwner', [address, { mint: MINT }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    const checked = walletBalance(address, data);
    await refreshRules;
    if (id !== reading) return;
    snapshot = checked;
    showCheck();
    resetPlan();
    put('message', 'balance updated. the planner now uses this snapshot.');
  } catch {
    if (id === reading) put('message', 'could not verify a mainnet balance. check the address and try again.');
  } finally {
    if (id === reading) get('check').disabled = false;
  }
}

function disconnect() {
  const wallet = connected;
  connected = null;
  if (wallet) Promise.resolve().then(() => wallet.features['standard:disconnect']?.disconnect()).catch(() => {});
}

function clear(useExample) {
  disconnect();
  get('address').value = '';
  invalidate();
  example = useExample;
  showCheck();
  resetPlan();
  if (example) get('plan').scrollIntoView({ block: 'start' });
  else get('address').focus();
}

async function connect(wallet) {
  invalidate();
  const id = reading;
  put('message', 'choose a public account in your wallet.');
  get('connect').disabled = true;
  get('clear').hidden = false;
  try {
    const result = await wallet.features['standard:connect'].connect();
    if (id !== reading) return;
    connected = wallet;
    const account = result.accounts.find(a => a.chains.includes(network) && isAddress(a.address));
    if (!account) throw new Error('no account');
    get('address').value = account.address;
    await check();
  } catch {
    if (id === reading) put('message', 'no mainnet account selected. you can paste a public address instead.');
  } finally {
    if (id === reading) get('connect').disabled = false;
  }
}

function listWallets() {
  const box = get('wallets');
  box.replaceChildren();
  for (const wallet of walletsFor(network, 'standard:connect')) {
    const button = el('button', 'chip', wallet.name);
    button.type = 'button';
    button.onclick = () => connect(wallet);
    box.append(button);
  }
  if (!box.children.length) box.append(el('span', '', 'no compatible wallet found. paste a public address above.'));
}

get('form').onsubmit = e => { e.preventDefault(); check(); };
get('address').oninput = invalidate;
get('connect').onclick = () => { listWallets(); get('wallets').hidden = !get('wallets').hidden; };
get('example').onclick = () => clear(true);
get('clear').onclick = () => clear(false);
get('retry').onclick = rules;
get('reset').onclick = resetPlan;
get('reserve').onclick = reserveMinimum;
get('all').onclick = () => { get('keep').value = '0'; renderPlan(); };
for (const b of modes) b.onclick = () => { mode = b.dataset.mode; renderPlan(); };
for (const k of fields) get(k).oninput = renderPlan;
startDiscovery();
onWalletsChanged(() => { if (!get('wallets').hidden) listWallets(); });
rules();
