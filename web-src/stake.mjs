// The stake panel (devnet preview): lock test $calm for 7, 14 or 30 days, see your share of the SOL
// that anyone funds, claim it, unstake after the unlock. Reads /api/stake/summary (the program's own
// accounts, decoded server-side); every transaction goes through stake-tx.mjs: built, checked against a
// strict list, simulated, shown on a confirm step, and only then signed. No APR is shown: rewards are
// only the SOL someone actually funded. ?mock serves made-up numbers and fakes the chain, and says so.
import { $, el } from './ui.mjs';
import { lookupWallet, schedule, saveCalendar } from './unlocks-core.mjs';
import { focusKeeper } from './focus.mjs';

import { toUnits, decimal, tiersOf, stakeShare, faucetHelp } from './stake-values.mjs';
export { toUnits };
const MOCK = new URLSearchParams(location.search).has('mock');
const TIERS = [{ tier: 0, days: 7, weight: 1 }, { tier: 1, days: 14, weight: 1.5 }, { tier: 2, days: 30, weight: 2.5 }];
const FEE = 0.000005;
const LOW_SOL = 0.001; // under this a lock's refundable rent and its fee may not fit
const LABEL = 'devnet · test tokens only';
const tag = () => el('span', 'sk-tag', LABEL);
const titled = (node) => { const r = el('div', 'sk-kr'); r.append(node, tag()); return r; };
const helpLink = (text = 'how to switch to devnet') => {
  const a = el('a', '', text);
  a.href = '#devnet-help';
  a.addEventListener('click', () => { const d = document.getElementById('devnet-help'); if (d) d.open = true; });
  return a;
};

const short = (a) => (a && a.length > 10 ? `${a.slice(0, 4)}\u2026${a.slice(-4)}` : a || '');
const n = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
const fmt = (v, d = 2) => (v === null ? '\u00b7' : v >= 1e6 ? `${Number((v / 1e6).toFixed(2))}m` : v.toLocaleString('en-US', { maximumFractionDigits: d }));
const solTxt = (v) => v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 9 }) + ' sol';
const pct = (f) => (f === null ? '\u00b7' : f >= 0.1 ? `${(f * 100).toFixed(1)}%` : f >= 0.001 ? `${(f * 100).toFixed(2)}%` : f > 0 ? 'under 0.1%' : '0%');
const day = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toLowerCase();
const explorer = (sig) => `https://solscan.io/tx/${sig}?cluster=devnet`;

const asAmount = (v) => {
  const [integer, fraction] = String(v).split('.');
  return BigInt(integer).toLocaleString('en-US') + (fraction ? '.' + fraction : '');
};
const accountLink = (name, address) => {
  const link = el('a', 'sk-link', name + ' ↗');
  link.href = 'https://explorer.solana.com/address/' + address + '?cluster=devnet';
  link.title = address; link.target = '_blank'; link.rel = 'noopener noreferrer';
  return link;
};
export function mountStake(root) {
  const keepFocus = focusKeeper(root);
  let offer = null; // the wallet links shown when this browser has none
  let sum = null, me = null, TX = null, bal = null, pending = null, tier = 1, busy = false;
  let terms = tiersOf(TIERS), seq = 0, reading = false, stale = true, choosing = false, retry = false;
  const termKey = (list) => JSON.stringify(list.map((t) => [t.days, t.weightBps]));
  const eligible = () => me && sum?.deployed && sum.wallet?.address === me.address && !stale;
  const goBusy = (v) => {
    busy = v;
    form.inert = wal.inert = pos.inert = v;
    refresh.disabled = v || reading;
    updatePreview();
    paintPositions();
  };
  const tx = async () => (TX ||= await import('./stake-tx.mjs'));

  // ---- the frame ----------------------------------------------------------------------------------
  const stats = el('div', 'sk-stats');
  const note = el('p', 'sk-note', 'rewards are designed to be funded by $calm creator fees. nothing is paid until sol is deposited, and here every deposit is test sol added by hand.');
  const tools = el('div', 'sk-tools');
  const refresh = el('button', 'chip sk-refresh', 'refresh');
  refresh.type = 'button';
  const stamp = el('span', 'sk-stamp', 'reading devnet…');
  const links = el('div', 'sk-links');
  const warning = el('p', 'sk-warning');
  warning.setAttribute('role', 'status');
  tools.append(refresh, stamp, links);
  const overview = el('div', 'sk-overview');
  overview.hidden = true;
  const wal = el('div', 'sk-wal');
  const form = el('div', 'sk-form');
  const conf = el('div', 'sk-conf glass');
  conf.hidden = true;
  const msg = el('p', 'sk-msg');
  msg.setAttribute('role', 'status');
  msg.setAttribute('aria-live', 'polite');
  const pos = el('div', 'sk-pos');
  const left = el('div', 'sk-l glass');
  left.append(titled(el('p', 'k', 'lock test $calm')), form);
  const right = el('div', 'sk-r glass');
  right.append(titled(el('p', 'k', 'your wallet')), wal, msg, conf);
  const grid = el('div', 'sk-grid');
  grid.append(left, right);
  const posWrap = el('section', 'sk-poswrap');
  posWrap.append(titled(el('h2', 'sk-h2', 'your positions')), pos);
  root.append(stats, note, tools, warning, grid, posWrap);
  posWrap.insertBefore(overview, pos);
  refresh.addEventListener('click', () => { if (!busy) { cancelReview(); reload(); } });
  if (MOCK) root.prepend(el('p', 'sk-mock', 'test mode: the numbers on this page are made up and nothing is sent.'));

  // ---- the five steps at the top: which are done, which is next -----------------------------------
  function paintSteps() {
    const list = me && sum?.wallet?.address === me.address ? sum.wallet.positions : [];
    const ready = list.some((p) => n(p.claimableSol) > 0);
    const now = !me ? 'connect' : list.length ? (ready ? 'claim' : 'share') : !bal ? null : bal.raw > 0n ? 'lock' : 'faucet';
    const order = ['connect', 'faucet', 'lock', 'share', 'claim'];
    for (const li of document.querySelectorAll('#sk-how [data-step]')) {
      const i = order.indexOf(li.dataset.step), at = order.indexOf(now);
      li.classList.toggle('now', i === at);
      li.classList.toggle('done', at > i);
      if (i === at) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    }
  }

  // ---- reads --------------------------------------------------------------------------------------
  function cancelReview() {
    if (pending) { pending = null; conf.hidden = true; conf.replaceChildren(); }
  }

  async function summary() {
    const request = ++seq, wallet = me?.address;
    const j = MOCK ? mock.summary() : wallet ? await lookupWallet(wallet) :
      await fetch('/api/stake/summary?cluster=devnet&t=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout(15000) }).then((r) => r.json());
    if (request !== seq || wallet !== me?.address) return;
    if (!j?.ok || j.cluster !== 'devnet' || !j.deployed || !j.testMint || j.decimals !== 6 ||
        (!MOCK && (!Number.isSafeInteger(j.slot) || !/^\d+$/.test(j.weightedStakeRaw))) ||
        (wallet && j.wallet?.address !== wallet)) throw new Error('devnet staking data unavailable. refresh to retry.');
    const current = tiersOf(j.tiers);
    if (termKey(terms) !== termKey(current)) {
      cancelReview(); form.replaceChildren();
    }
    terms = current;
    sum = j; stale = false;
    links.replaceChildren();
    if (!MOCK) links.append(accountLink('program', j.program), accountLink('vault', j.vault), accountLink('reward pool', j.config));
    stamp.textContent = MOCK ? 'practice session' : 'devnet · slot ' + j.slot.toLocaleString('en-US');
    paint();
  }

  async function balances() {
    const wallet = me?.address;
    if (!wallet || !sum?.deployed) return;
    if (MOCK) {
      bal ??= /empty/.test(location.search) ? { raw: 0n, sol: 0 } : { raw: 25000000000n, sol: 1.42 };
      return paintWallet();
    }
    const call = async (method, params) => {
      const r = await fetch('/api/rpc-devnet', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await r.json();
      if (!r.ok || j.error || j.result?.value === undefined) throw new Error('wallet balance unavailable. refresh to retry.');
      return j.result.value;
    };
    // Only this account can be debited by stakeIx. Other accounts may
    // contain the same mint but cannot be spent by this transaction.
    const ata = (await tx()).stakeAccount(wallet, sum);
    const opts = { commitment: 'confirmed', minContextSlot: sum.slot };
    const [tokens, lamports] = await Promise.all([
      call('getTokenAccountsByOwner', [wallet, { mint: sum.mint }, { ...opts, encoding: 'jsonParsed' }]),
      call('getBalance', [wallet, opts]),
    ]);
    if (me?.address !== wallet) return;
    const found = tokens.find((a) => a.pubkey === ata);
    bal = { raw: found ? BigInt(found.account.data.parsed.info.tokenAmount.amount) : 0n, sol: lamports / 1e9 };
    paintWallet();
  }

  async function reload() {
    if (reading) { retry = true; return; }
    reading = true; refresh.disabled = true; warning.textContent = '';
    try {
      await summary();
      if (me && sum?.wallet?.address === me.address && !retry) await balances();
    } catch (e) {
      stale = true; bal = null; cancelReview();
      warning.textContent = 'could not refresh devnet. displayed values may be stale. refresh before continuing.';
      stamp.textContent = 'waiting for devnet';
      paintWallet();
    } finally {
      reading = false; refresh.disabled = busy;
      updatePreview(); paintPositions(); keepFocus();
      if (retry) { retry = false; await reload(); }
    }
  }

  // ---- paint --------------------------------------------------------------------------------------
  function stat(k, v, sub) { const d = el('div', 'sk-stat'); d.append(el('span', 'k', k), el('b', '', v)); if (sub) d.append(el('span', 'sub', sub)); return d; }
  function paint() {
    if (!sum?.deployed) {
      stats.replaceChildren(stat('status', 'not deployed yet', 'the staking program is not on devnet yet. check back soon.'));
      form.replaceChildren(); pos.replaceChildren(); posWrap.hidden = true;
      paintWallet();
      return;
    }
    const funded = n(sum.fundedSol) ?? 0;
    stats.replaceChildren(
      stat('test $calm locked', fmt(n(sum.totalStaked), 0), `${fmt(n(sum.positions), 0)} position${+sum.positions === 1 ? '' : 's'}`),
      stat('test sol funded so far', solTxt(funded), funded > 0 ? `${solTxt(n(sum.claimedSol))} claimed` : 'nothing funded yet'),
      stat('lock lengths', terms.map((t) => t.days).join(' · ') + ' days', terms.map((t) => t.weight + '×').join(' · ') + ' weight'),
    );
    paintForm(); paintWallet(); paintPositions();
  }

  const amt = el('input', 'sk-in');
  amt.type = 'text'; amt.inputMode = 'decimal'; amt.autocomplete = 'off'; amt.placeholder = '0'; amt.id = 'sk-amt'; amt.maxLength = 64;
  amt.addEventListener('input', () => { cancelReview(); updatePreview(); });
  amt.setAttribute('aria-describedby', 'sk-amt-k');
  const preview = el('p', 'sk-prev');
  const go = el('button', 'btn primary sk-go', 'review test lock');
  go.type = 'button';
  function paintForm() {
    if (form.childElementCount) return updatePreview();
    const lab = el('label', 'sk-lab', 'amount of test $calm');
    lab.htmlFor = 'sk-amt';
    const row = el('div', 'sk-amt');
    const max = el('button', 'chip sk-max', 'max');
    max.type = 'button';
    max.addEventListener('click', () => { if (bal?.raw && !busy) { cancelReview(); amt.value = decimal(bal.raw, sum.decimals, false); updatePreview(); } });
    row.append(amt, el('span', 'sk-unit', '$calm'), max);
    const k = el('span', 'sk-amt-k', '');
    k.id = 'sk-amt-k';
    const tiers = el('div', 'sk-tiers');
    tiers.setAttribute('role', 'radiogroup');
    tiers.setAttribute('aria-label', 'lock length');
    const paintTiers = () => tiers.replaceChildren(...terms.map((t) => {
      const b = el('button', `sk-tier${t.tier === tier ? ' on' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(t.tier === tier));
      b.append(el('b', '', `${t.days} days`), el('span', 'w', `${t.weight}\u00d7 weight`), el('span', 'u', `unlocks ${day(Date.now() + t.days * 86_400_000)}`));
      b.addEventListener('click', () => {
        if (busy) return;
        cancelReview(); tier = t.tier; paintTiers(); updatePreview();
        tiers.children[tier].focus({ preventScroll: true });
      });
      return b;
    }));
    paintTiers();
    form.append(lab, row, k, el('p', 'sk-lab2', 'lock length'), tiers, preview, go, el('p', 'sk-fine', 'no early unstake: the tokens come back after the unlock time, not before. this is devnet: test tokens, no real value.'));
    updatePreview();
  }
  go.addEventListener('click', () => review({ kind: 'stake' }));
  function updatePreview() {
    const dec = sum?.decimals ?? 6;
    const u = toUnits(amt.value, dec);
    const t = terms[tier];
    if ($('sk-amt-k')) $('sk-amt-k').textContent = bal ? 'available to lock · ' + decimal(bal.raw, dec) + ' test $calm' : '';
    const tooMuch = u && bal && u > bal.raw;
    const invalid = Boolean(amt.value && (!u || tooMuch));
    amt.setAttribute('aria-invalid', String(invalid));
    go.disabled = !u || !bal || !!tooMuch || !eligible() || busy || reading || !!pending;
    if (!u) { preview.textContent = invalid ? 'enter a positive amount with up to six decimal places.' : 'enter an amount to see your share.'; return; }
    if (tooMuch) { preview.textContent = 'this amount is above your spendable balance.'; return; }
    const pool = BigInt(sum?.weightedStakeRaw ?? toUnits(sum?.weightedStake, dec) ?? 0);
    const result = stakeShare(u, t, pool, BigInt(sum?.wallet?.weightedRaw ?? 0));
    preview.replaceChildren(el('b', '', pct(result.position)), ' of the next deposit for this lock · ' + decimal(result.weight, dec) + ' weighted $calm.');
    if (sum?.wallet?.positions.length) preview.append(' all your positions together would have ' + pct(result.wallet) + '.');
    if (!me) preview.append(el('span', 'sk-need', ' connect a wallet to review.'));
  }

  function paintWallet() {
    paintSteps();
    if (!me) {
      if (choosing) return; // the wallet list is open: a background refresh leaves it alone
      const b = el('button', 'btn glass sk-connect', 'connect a devnet wallet');
      b.type = 'button';
      b.addEventListener('click', pick);
      const f = el('p', 'sk-fine', 'phantom or solflare, switched to devnet first. you review and sign each action. ');
      f.append(helpLink());
      wal.replaceChildren(b, f, ...(offer ? [offer] : []));
      keepFocus();
      return;
    }
    const off = el('button', 'chip sk-off', 'disconnect');
    off.type = 'button';
    off.addEventListener('click', async () => {
      if (busy) return;
      const old = me;
      ++seq; me = null; bal = null; stale = true; cancelReview();
      msg.replaceChildren(); paintWallet(); paintPositions(); updatePreview();
      await old?.disconnect?.();
      await reload();
    });
    const row = el('div', 'sk-me');
    row.append(el('code', 'sk-addr', short(me.address)), off);
    const b = el('p', 'sk-bal');
    if (bal) b.append(el('span', '', decimal(bal.raw, sum.decimals) + ' test $calm'), el('span', '', solTxt(bal.sol) + ' devnet'));
    else b.append(el('span', '', stale ? 'waiting for balances' : 'reading balances…'));
    wal.replaceChildren(row, b);
    // the test faucet (devnet only): 10,000 test $calm and a little devnet sol, once a day per wallet
    if (sum?.testMint && bal && (bal.raw < 1000000n || bal.sol < LOW_SOL)) {
      const f = el('button', 'btn glass sk-faucet', 'get 10,000 test $calm');
      f.type = 'button';
      f.addEventListener('click', () => faucet(f));
      wal.append(f, el('p', 'sk-fine', 'free test tokens and a pinch of devnet sol for fees, once a day per wallet. they have no value.'));
    }
    updatePreview();
    keepFocus();
  }
  async function pick() {
    if (busy || choosing) return;
    if (MOCK) { me = { name: 'mock', address: 'Dm4kXq3nWv9rTtF2yHcL8pJ5sB6gE1uN7aZoR3iKmV2x', disconnect: async () => {} }; return reload(); }
    let m;
    try { m = await tx(); }
    catch { msg.textContent = 'could not load the wallet. refresh the page and try again.'; return; }
    const ws = m.signers();
    if (!ws.length) return noWallet();
    choosing = true; offer = null;
    const list = el('div', 'sk-wlist');
    list.append(...ws.map((w) => {
      const b = el('button', 'chip sk-wpick');
      b.type = 'button';
      if (w.icon) { const i = el('img'); i.src = w.icon; i.alt = ''; i.width = 18; i.height = 18; b.append(i); }
      b.append(w.name.toLowerCase());
      b.addEventListener('click', async () => {
        if (busy) return;
        list.inert = true;
        try { me = await m.connect(w); }
        catch (e) {
          list.inert = false;
          if (e?.code === 'wrong-network' || e?.code === 'no-account') msg.replaceChildren('this wallet is still on mainnet. switch it to devnet, then connect again. ', helpLink());
          else if (e?.code === 'unsupported-wallet') msg.textContent = 'this wallet cannot sign here. try phantom or solflare.';
          else msg.replaceChildren('the wallet did not connect. open it, unlock it, check it is on devnet and try again. ', helpLink());
          return;
        }
        choosing = false; stale = true; bal = null;
        msg.textContent = '';
        await reload();
      });
      return b;
    }));
    const cancel = el('button', 'chip', 'back');
    cancel.type = 'button';
    cancel.addEventListener('click', () => { choosing = false; paintWallet(); wal.querySelector('.sk-connect')?.focus({ preventScroll: true }); });
    list.append(cancel);
    wal.replaceChildren(list);
    list.querySelector('button').focus({ preventScroll: true });
  }

  // no wallet in this browser: a phone browser never has one, so open the page inside the wallet app
  function noWallet() {
    const row = el('div', 'sk-wlist');
    const phone = matchMedia('(pointer: coarse)').matches;
    const to = encodeURIComponent(location.origin + '/stake'), ref = encodeURIComponent(location.origin);
    for (const [name, open, get] of [['phantom', 'https://phantom.app/ul/browse/', 'https://phantom.app/download'], ['solflare', 'https://solflare.com/ul/v1/browse/', 'https://solflare.com/download']]) {
      const a = el('a', 'chip sk-get', phone ? 'open in ' + name : 'get ' + name + ' ↗');
      a.href = phone ? open + to + '?ref=' + ref : get;
      a.rel = 'noopener noreferrer';
      if (!phone) a.target = '_blank';
      row.append(a);
    }
    offer = row;
    paintWallet();
    msg.textContent = phone ? 'no wallet in this browser. open this page inside your wallet app, switch it to devnet and connect there.'
      : 'no wallet found in this browser. add one, switch it to devnet, then refresh this page.';
  }

  async function faucet(btn) {
    if (busy || !me) return;
    cancelReview(); goBusy(true);
    btn.disabled = true; btn.textContent = 'sending test tokens…';
    try {
      const refusal = MOCK && new URLSearchParams(location.search).get('faucet');
      const j = refusal ? { ok: false, error: refusal } : MOCK ? { ok: true } : await fetch('/api/stake/faucet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: me.address }) }).then((r) => r.json()).catch(() => null);
      if (!j?.ok) {
        const help = faucetHelp(j?.error);
        msg.replaceChildren(help);
        if (help.includes('calculator')) { const a = el('a', '', 'open the calculator →'); a.href = '/lock-calculator'; msg.append(' ', a); }
        return;
      }
      msg.textContent = '10,000 test $calm and 0.003 test sol are on the way.';
      if (MOCK) { bal = { raw: 10000000000n, sol: 0.003 }; return paintWallet(); }
      const before = bal.raw;
      for (let i = 0; i < 8 && bal.raw <= before; i++) { await new Promise((r) => setTimeout(r, 1500)); await balances(); }
      if (bal.raw > before) msg.textContent = 'test tokens arrived. choose a lock to continue.';
      else msg.textContent = 'sent, but devnet is slow. refresh in a moment to see your balance.';
      if (j.signature) msg.append(' ', txLink(j.signature));
    } catch (e) { msg.textContent = String(e.message).toLowerCase(); }
    finally { goBusy(false); paintWallet(); }
  }

  function txLink(signature) {
    const a = el('a', '', 'view transaction ↗');
    a.href = explorer(signature); a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  }

  function paintPositions() {
    paintSteps();
    const w = sum?.wallet;
    posWrap.hidden = !me;
    overview.hidden = true;
    if (!me) { pos.replaceChildren(); overview.replaceChildren(); return; }
    const list = w?.address === me.address ? w.positions : [];
    if (!list.length) { pos.replaceChildren(el('p', 'sk-empty', stale ? 'waiting for your positions.' : 'no positions yet. lock some test $calm above.')); return; }
    overview.replaceChildren(stat('your locked test $calm', asAmount(w.staked)), stat('your share', pct(w.share)), stat('ready to claim', solTxt(n(w.claimableSol))));
    overview.hidden = false;
    const ol = el('ol', 'sk-list');
    const hd = el('li', 'sk-li hd');
    for (const t of ['locked', 'lock', 'unlock', 'claimable', 'share', '']) hd.append(el('span', '', t));
    ol.append(hd);
    for (const p of list) {
      const li = el('li', `sk-li${p.unlocked ? ' sk-unl' : ''}`);
      li.dataset.position = p.id;
      const acts = el('span', 'sk-acts');
      const c = el('button', 'chip sk-claim', 'claim test sol');
      c.type = 'button';
      c.disabled = !(n(p.claimableSol) > 0) || busy || reading || stale || !!pending;
      c.addEventListener('click', () => review({ kind: 'claim', p }));
      acts.append(c);
      if (p.unlocked) {
        const u = el('button', 'chip sk-unstake', 'unstake test $calm');
        u.type = 'button';
        u.disabled = busy || reading || stale || !!pending;
        u.addEventListener('click', () => review({ kind: 'unstake', p }));
        acts.append(u);
      }
      // each cell names itself, for the stacked layout on phones (the header row is hidden there)
      const cell = (tag, cls, k, v) => { const c = el(tag, cls, v); c.dataset.k = k; return c; };
      li.append(
        cell('b', 'sk-amtc', 'locked', asAmount(p.amount) + ' $calm'),
        cell('span', '', 'lock', p.days + ' days · ' + p.weight + '×'),
        cell('span', p.unlocked ? 'sk-ok' : '', 'unlock', p.unlocked ? 'unlocked' : day(p.unlock)),
        cell('span', '', 'claimable', solTxt(n(p.claimableSol))),
        cell('span', '', 'share', pct(n(p.share))),
        acts,
      );
      ol.append(li);
    }
    pos.replaceChildren(ol);
    if (!MOCK && eligible() && !busy && !reading && !pending && list.some(p => !p.unlocked)) {
      const strip = el('div', 'sk-tools');
      const save = el('button', 'chip', 'save to calendar ↓');
      const note = el('span', 'sk-fine', 'upcoming unlocks · devnet only');
      note.setAttribute('role', 'status');
      save.type = 'button';
      save.onclick = () => {
        if (busy || reading || pending || !eligible() || sum.wallet !== w) return;
        try {
          saveCalendar(schedule(sum, me.address).calendar);
          note.textContent = 'import the .ics file into your calendar. unstaking is manual.';
        } catch { note.textContent = 'could not verify the schedule. refresh and try again.'; }
      };
      strip.append(save, note);
      pos.append(strip);
    }
    pos.append(el('p', 'sk-fine', 'claim lights up once a new sol deposit reaches your lock. claiming never ends the lock. each position keeps the length and weight it was opened with.'));
  }

  // ---- review, then sign --------------------------------------------------------------------------
  function words(act) {
    if (act.kind === 'stake') {
      const t = terms[act.tier];
      return ['lock ' + decimal(act.amount, sum.decimals) + ' test $calm for ' + t.days + ' days (' + t.weight + '× weight).',
        'expected unlock ' + day(Date.now() + t.days * 86400000) + '. no early withdrawals.',
        'estimated fee ' + FEE + ' sol, plus ' + decimal(pending.rent, 9) + ' sol in refundable rent.'];
    }
    const p = act.p;
    const tokens = asAmount(p.amount) + ' test $calm';
    const reward = solTxt(n(p.claimableSol));
    if (act.kind === 'claim') return ['claim ' + reward + ' from your ' + p.days + '-day position.',
      tokens + (p.unlocked ? ' remains available to unstake.' : ' stays locked until ' + day(p.unlock) + '.'),
      n(p.claimableSol) <= FEE ? 'the estimated fee of ' + FEE + ' sol equals or exceeds this reward. you can wait or claim with unstake.' : 'estimated fee ' + FEE + ' sol.'];
    return ['return ' + tokens + ' from your ' + p.days + '-day position.', 'collect the remaining ' + reward + ' and close the position to recover its rent.', 'estimated fee ' + FEE + ' sol. recreating a missing token account also requires rent.'];
  }
  async function review(spec) {
    if (busy || reading || !eligible() || pending) return;
    const dec = +sum.decimals || 6;
    const act = spec.kind === 'stake'
      ? { kind: 'stake', owner: me.address, amount: toUnits(amt.value, dec), tier, id: BigInt(Date.now()) }
      : { kind: spec.kind, owner: me.address, id: BigInt(spec.p.id), p: spec.p };
    if (act.kind === 'stake' && !act.amount) return;
    if (act.kind === 'stake' && (!bal || act.amount > bal.raw)) return;
    goBusy(true);
    msg.textContent = 'checking the transaction on devnet…';
    conf.hidden = true;
    try {
      const oldTerms = termKey(terms);
      await summary();
      if (!eligible() || oldTerms !== termKey(terms)) throw new Error('the lock terms changed. review them again.');
      if (act.p) {
        act.p = sum.wallet.positions.find((p) => p.id === spec.p.id);
        if (!act.p || (act.kind === 'claim' ? !(n(act.p.claimableSol) > 0) : !act.p.unlocked)) throw new Error('position changed. review the latest balance.');
      }
      const rec = { cluster: sum.cluster, program: sum.program, mint: sum.mint, tokenProgram: sum.tokenProgram };
      pending = MOCK ? { act, units: 23412, rent: 628300 } : await (await tx()).prepare(act, rec);
      pending.rec = rec; pending.terms = oldTerms; pending.at = Date.now();
      msg.textContent = '';
      showConfirm(act);
    } catch (e) {
      msg.textContent = String((await tx().then((m) => m.friendly(e)).catch(() => e)).message);
      pending = null;
    } finally { goBusy(false); }
  }
  function showConfirm(act) {
    const ul = el('ul', 'sk-what');
    for (const t of words(act)) ul.append(el('li', '', t));
    const sign = el('button', 'btn primary sk-sign', 'sign on devnet');
    sign.type = 'button';
    const back = el('button', 'chip sk-back', 'back');
    back.type = 'button';
    back.addEventListener('click', () => { if (!busy) { cancelReview(); updatePreview(); paintPositions(); } });
    sign.addEventListener('click', () => send(sign, back));
    const btns = el('div', 'sk-btns');
    btns.append(back, sign);
    const caution = el('p', 'sk-fine', 'if the wallet warns you or shows an error, it is probably on mainnet. reject it, switch to devnet and try again. ');
    caution.append(helpLink());
    conf.replaceChildren(titled(el('p', 'k', 'you are about to')), ul, el('p', 'sk-sim', `simulated on devnet: it works${pending.units ? `, ${pending.units.toLocaleString('en-US')} compute units` : ''}. your wallet shows the same transaction next.`), caution, btns);
    conf.hidden = false;
    sign.focus({ preventScroll: true });
    conf.scrollIntoView({ block: 'nearest' });
  }
  async function send(sign, back) {
    if (busy || !pending || !eligible()) return;
    const request = pending, owner = me;
    goBusy(true); sign.disabled = true; back.disabled = true;
    sign.textContent = 'checking current terms…';
    let sent = null, asked = false;
    try {
      await summary();
      if (pending !== request || request.terms !== termKey(terms) || Date.now() - request.at > 60000 || owner !== me) {
        throw new Error('review expired or terms changed. review again before signing.');
      }
      if (request.act.p) {
        const p = sum.wallet.positions.find((p) => p.id === request.act.p.id);
        if (!p || p.claimableSol !== request.act.p.claimableSol || (request.act.kind === 'unstake' && !p.unlocked)) {
          throw new Error('the position changed. review the latest reward before signing.');
        }
      }
      sign.textContent = 'waiting for your wallet…'; asked = true;
      const sig = MOCK ? await new Promise((r) => setTimeout(() => r(null), 450))
        : await (await tx()).signAndSend(owner, request, request.rec, (id) => {
          sent = id; sign.textContent = 'sent. confirming…';
          msg.replaceChildren('confirming… ', txLink(id));
        });
      if (MOCK) mock.apply(request.act);
      const kind = request.act.kind;
      msg.replaceChildren((MOCK ? 'practice · ' : 'confirmed · ') + (kind === 'stake' ? 'locked' : kind === 'claim' ? 'claimed' : 'unstaked') + '. ');
      if (sig) msg.append(txLink(sig));
      if (kind === 'stake') amt.value = '';
      cancelReview();
      await reload();
    } catch (e) {
      if (sent) msg.replaceChildren('sent. check the result before trying again. ', txLink(sent));
      else {
        const f = await tx().then((m) => m.friendly(e)).catch(() => e);
        // a wallet on mainnet often fails with its own unhelpful words, so name the likely cause
        if (asked && ['other', 'wrong-network', 'not-signed'].includes(f.code)) msg.replaceChildren('that did not go through. your wallet may still be on mainnet: switch it to devnet, refresh and try again. ', helpLink());
        else msg.textContent = String(f.message);
      }
      cancelReview();
    } finally { goBusy(false); }
  }
  // ---- test mode ----------------------------------------------------------------------------------
  const mock = {
    positions: /empty/.test(location.search) ? [] : [
      { id: '1', amountRaw: '12000000000', tier: 1, offset: 10, due: 42100000n },
      { id: '2', amountRaw: '3000000000', tier: 0, offset: -4, due: 9300000n },
      // opened before the terms changed: it keeps its own 90 days, weight and unlock date
      { id: '3', amountRaw: '4000000000', tier: 2, offset: 88, due: 0n, own: { days: 90, weight: 2.5, weightBps: 25000 } },
    ].map((p) => ({ ...p, unlock: new Date(Date.now() + p.offset * 86400000).toISOString(), unlocked: p.offset < 0,
      due: /unfunded/.test(location.search) ? 0n : p.due })),
    claimed: /unfunded/.test(location.search) ? 0n : 1120000000n,
    summary() {
      const funded = /unfunded/.test(location.search) ? 0n : 3500000000n;
      let staked = 0n, weighted = 0n, due = 0n;
      for (const p of this.positions) {
        const term = p.own || terms[p.tier], amount = BigInt(p.amountRaw);
        const w = amount * BigInt(term.weightBps) / 10000n;
        staked += amount; weighted += w; due += p.due;
        Object.assign(p, { days: term.days, weight: term.weight, amount: decimal(amount, 6, false),
          weightedRaw: String(w), claimableSol: decimal(p.due, 9, false) });
      }
      const pool = 299000000000n + weighted;
      for (const p of this.positions) p.share = Number(p.weightedRaw) / Number(pool);
      const wallet = me && { address: me.address, staked: decimal(staked, 6, false), claimableSol: decimal(due, 9, false),
        weightedRaw: String(weighted), share: Number(weighted) / Number(pool), positions: this.positions };
      return { ok: true, cluster: 'devnet', deployed: true, testMint: true, decimals: 6, tiers: TIERS, wallet,
        totalStaked: decimal(185000000000n + staked, 6, false), weightedStakeRaw: String(pool), positions: 12 + this.positions.length,
        fundedSol: decimal(funded, 9, false), claimedSol: decimal(this.claimed, 9, false), unclaimedSol: decimal(funded - this.claimed, 9, false) };
    },
    apply(act) {
      if (act.kind === 'stake') {
        bal.raw -= act.amount;
        this.positions.unshift({ id: String(act.id), amountRaw: String(act.amount), tier: act.tier,
          unlock: new Date(Date.now() + terms[act.tier].days * 86400000).toISOString(), unlocked: false, due: 0n });
        return;
      }
      bal.sol += Number(act.p.due) / 1e9;
      this.claimed += act.p.due;
      act.p.due = 0n;
      if (act.kind === 'unstake') {
        bal.raw += BigInt(act.p.amountRaw);
        this.positions = this.positions.filter((p) => p !== act.p);
      }
    },
  };

  reload();
  const refreshIfIdle = () => {
    if (me && !busy && !pending && !choosing && document.visibilityState === 'visible') reload();
  };
  setInterval(refreshIfIdle, 30000);
  document.addEventListener('visibilitychange', refreshIfIdle);
}

const root = document.getElementById('stake-app');
if (root) mountStake(root);
