// The stake panel (devnet preview): lock test $calm for 7, 30 or 90 days, see your share of the SOL
// that anyone funds, claim it, unstake after the unlock. Reads /api/stake/summary (the program's own
// accounts, decoded server-side); every transaction goes through stake-tx.mjs: built, checked against a
// strict list, simulated, shown on a confirm step, and only then signed. No APR is shown: rewards are
// only the SOL someone actually funded. ?mock serves made-up numbers and fakes the chain, and says so.
import { $, el } from './ui.mjs';

const MOCK = new URLSearchParams(location.search).has('mock');
const TIERS = [{ tier: 0, days: 7, weight: 1 }, { tier: 1, days: 30, weight: 1.5 }, { tier: 2, days: 90, weight: 2.5 }];
const RENT = 0.0017; // a position account's rent (116 bytes), returned when it closes at unstake
const FEE = 0.000005;

const short = (a) => (a && a.length > 10 ? `${a.slice(0, 4)}\u2026${a.slice(-4)}` : a || '');
const n = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
const fmt = (v, d = 2) => (v === null ? '\u00b7' : v >= 1e6 ? `${Number((v / 1e6).toFixed(2))}m` : v.toLocaleString('en-US', { maximumFractionDigits: d }));
const solTxt = (v) => (v === null ? '\u00b7' : v === 0 ? '0 sol' : v < 0.0001 ? '< 0.0001 sol' : `${Number(v.toFixed(v < 1 ? 4 : 3))} sol`);
const pct = (f) => (f === null ? '\u00b7' : f >= 0.1 ? `${(f * 100).toFixed(1)}%` : f >= 0.001 ? `${(f * 100).toFixed(2)}%` : f > 0 ? 'under 0.1%' : '0%');
const day = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toLowerCase();
const explorer = (sig) => `https://solscan.io/tx/${sig}?cluster=devnet`;

/** "1,234.5" → base units, exactly (no float), or null. */
export function toUnits(s, decimals) {
  const t = String(s ?? '').trim().replaceAll(',', '');
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  if (f.length > decimals) return null;
  const u = BigInt((w || '0') + f.padEnd(decimals, '0'));
  return u > 0n ? u : null;
}

export function mountStake(root) {
  let sum = null, me = null, TX = null, bal = null, pending = null, tier = 1, busy = false;
  const tx = async () => (TX ||= await import('./stake-tx.mjs'));

  // ---- the frame ----------------------------------------------------------------------------------
  const stats = el('div', 'sk-stats');
  const note = el('p', 'sk-note', 'no apr here: the only rewards are the sol someone actually sends to the pool, split at once by weighted stake.');
  const wal = el('div', 'sk-wal');
  const form = el('div', 'sk-form');
  const conf = el('div', 'sk-conf glass');
  conf.hidden = true;
  const msg = el('p', 'sk-msg');
  msg.setAttribute('role', 'status');
  msg.setAttribute('aria-live', 'polite');
  const pos = el('div', 'sk-pos');
  const left = el('div', 'sk-l glass');
  left.append(el('p', 'k', 'lock'), form);
  const right = el('div', 'sk-r glass');
  right.append(el('p', 'k', 'your wallet'), wal, msg, conf);
  const grid = el('div', 'sk-grid');
  grid.append(left, right);
  const posWrap = el('section', 'sk-poswrap');
  posWrap.append(el('h2', 'sk-h2', 'your positions'), pos);
  root.append(stats, note, grid, posWrap);
  if (MOCK) root.prepend(el('p', 'sk-mock', 'test mode: the numbers on this page are made up and nothing is sent.'));

  // ---- reads --------------------------------------------------------------------------------------
  async function summary() {
    const q = new URLSearchParams({ cluster: 'devnet', ...(me ? { wallet: me.address } : {}), ...(me ? { t: String(Date.now()) } : {}) });
    const j = MOCK ? mock.summary() : await fetch(`/api/stake/summary?${q}`, { cache: 'no-store' }).then((r) => r.json());
    if (!j?.ok) throw new Error(j?.message || 'the staking summary is not answering.');
    sum = j;
    paint();
  }
  async function balances() {
    if (!me || !sum?.deployed) return;
    if (MOCK) { bal = bal ?? (/empty/.test(location.search) ? { calm: 0, sol: 0 } : { calm: 25_000, sol: 1.42 }); return paintWallet(); }
    const call = (method, params) => fetch('/api/rpc-devnet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());
    try {
      const [t, s] = await Promise.all([
        call('getTokenAccountsByOwner', [me.address, { mint: sum.mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
        call('getBalance', [me.address, { commitment: 'confirmed' }]),
      ]);
      let calm = 0;
      for (const a of t.result?.value || []) calm += Number(a.account?.data?.parsed?.info?.tokenAmount?.uiAmount ?? 0);
      bal = { calm, sol: (s.result?.value ?? 0) / 1e9 };
    } catch { bal = null; }
    paintWallet();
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
      stat('sol funded so far', solTxt(funded), funded > 0 ? `${solTxt(n(sum.claimedSol))} claimed` : 'nothing funded yet'),
      stat('lock lengths', '7 \u00b7 30 \u00b7 90 days', '1\u00d7 \u00b7 1.5\u00d7 \u00b7 2.5\u00d7 weight'),
    );
    paintForm(); paintWallet(); paintPositions();
  }

  const amt = el('input', 'sk-in');
  amt.type = 'text'; amt.inputMode = 'decimal'; amt.autocomplete = 'off'; amt.placeholder = '0'; amt.id = 'sk-amt';
  amt.setAttribute('aria-describedby', 'sk-amt-k');
  const preview = el('p', 'sk-prev');
  const go = el('button', 'btn primary sk-go', 'review');
  go.type = 'button';
  function paintForm() {
    if (form.childElementCount) return updatePreview();
    const lab = el('label', 'sk-lab', 'amount of test $calm');
    lab.htmlFor = 'sk-amt';
    const row = el('div', 'sk-amt');
    const max = el('button', 'chip sk-max', 'max');
    max.type = 'button';
    max.addEventListener('click', () => { if (bal?.calm) { amt.value = String(Math.floor(bal.calm * 1e6) / 1e6); updatePreview(); } });
    row.append(amt, el('span', 'sk-unit', '$calm'), max);
    const k = el('span', 'sk-amt-k', '');
    k.id = 'sk-amt-k';
    const tiers = el('div', 'sk-tiers');
    tiers.setAttribute('role', 'radiogroup');
    tiers.setAttribute('aria-label', 'lock length');
    const paintTiers = () => tiers.replaceChildren(...TIERS.map((t) => {
      const b = el('button', `sk-tier${t.tier === tier ? ' on' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(t.tier === tier));
      b.append(el('b', '', `${t.days} days`), el('span', 'w', `${t.weight}\u00d7 weight`), el('span', 'u', `unlocks ${day(Date.now() + t.days * 86_400_000)}`));
      b.addEventListener('click', () => { tier = t.tier; paintTiers(); updatePreview(); });
      return b;
    }));
    paintTiers();
    amt.addEventListener('input', updatePreview);
    go.addEventListener('click', () => review({ kind: 'stake' }));
    form.append(lab, row, k, el('p', 'sk-lab2', 'lock length'), tiers, preview, go, el('p', 'sk-fine', 'no early unstake: the tokens come back after the unlock time, not before. this is devnet: test tokens, no real value.'));
    updatePreview();
  }
  function updatePreview() {
    const dec = +sum?.decimals || 6;
    const u = toUnits(amt.value, dec);
    const t = TIERS[tier];
    $('sk-amt-k') && ($('sk-amt-k').textContent = bal ? `in this wallet: ${fmt(bal.calm)} test $calm` : '');
    if (!u) { preview.textContent = 'enter an amount to see your share.'; go.disabled = true; return; }
    const w = (Number(u) / 10 ** dec) * t.weight;
    const total = n(sum?.weightedStake) ?? 0; // whole tokens, weighted (the summary's units)
    const share = w / (total + w);
    preview.replaceChildren('your share of anything funded from now on: ', el('b', '', pct(share)), `, while the others stay as they are. unlocks ${day(Date.now() + t.days * 86_400_000)}.`);
    go.disabled = !me || busy;
    if (!me) preview.append(el('span', 'sk-need', ' connect a wallet to review.'));
  }

  function paintWallet() {
    if (!me) {
      const b = el('button', 'btn glass sk-connect', 'connect wallet');
      b.type = 'button';
      b.addEventListener('click', pick);
      wal.replaceChildren(b, el('p', 'sk-fine', 'phantom or solflare, switched to devnet. each action is one transaction you review and sign.'));
      return;
    }
    const off = el('button', 'chip sk-off', 'disconnect');
    off.type = 'button';
    off.addEventListener('click', async () => { await me?.disconnect?.(); me = null; bal = null; pending = null; conf.hidden = true; await summary().catch(() => {}); });
    const row = el('div', 'sk-me');
    row.append(el('code', 'sk-addr', short(me.address)), off);
    const b = el('p', 'sk-bal');
    if (bal) b.append(el('span', '', `${fmt(bal.calm)} test $calm`), el('span', '', `${solTxt(bal.sol)} devnet`));
    else b.append(el('span', '', 'reading balances\u2026'));
    wal.replaceChildren(row, b);
    // the test faucet (devnet only): 10,000 test $calm and a little devnet sol, once a day per wallet
    if (sum?.testMint && bal && bal.calm < 1) {
      const f = el('button', 'btn glass sk-faucet', 'get 10,000 test $calm');
      f.type = 'button';
      f.addEventListener('click', () => faucet(f));
      wal.append(f, el('p', 'sk-fine', 'free test tokens and a pinch of devnet sol for fees, once a day per wallet. they have no value.'));
    }
    updatePreview();
  }
  async function pick() {
    if (MOCK) { me = { name: 'mock', address: 'Dm4kXq3nWv9rTtF2yHcL8pJ5sB6gE1uN7aZoR3iKmV2x', sign: async (t) => t, disconnect: async () => {} }; await summary(); return balances(); }
    const m = await tx();
    const ws = m.signers();
    if (!ws.length) { wal.replaceChildren(el('p', 'sk-fine', 'no solana wallet found in this browser. install phantom or solflare, switch it to devnet, then reload.')); return; }
    const list = el('div', 'sk-wlist');
    list.append(...ws.map((w) => {
      const b = el('button', 'chip sk-wpick');
      b.type = 'button';
      if (w.icon) { const i = el('img'); i.src = w.icon; i.alt = ''; i.width = 18; i.height = 18; b.append(i); }
      b.append(w.name.toLowerCase());
      b.addEventListener('click', async () => {
        try { me = await m.connect(w); } catch { msg.textContent = 'the wallet did not connect.'; return; }
        msg.textContent = '';
        await summary().catch((e) => { msg.textContent = String(e.message).toLowerCase(); });
        balances();
      });
      return b;
    }));
    wal.replaceChildren(list);
  }

  async function faucet(btn) {
    btn.disabled = true; btn.textContent = 'sending test tokens\u2026';
    try {
      const j = MOCK ? { ok: true } : await fetch('/api/stake/faucet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: me.address }) }).then((r) => r.json());
      if (!j?.ok) throw new Error(j?.error || 'the faucet is not answering. try again in a minute.');
      msg.textContent = '10,000 test $calm and 0.01 devnet sol are on the way.';
      if (MOCK) { bal = { calm: 10_000, sol: 0.01 }; return paintWallet(); }
      for (let i = 0; i < 8 && !(bal?.calm >= 1); i++) { await new Promise((r) => setTimeout(r, 1500)); await balances(); }
      if (bal?.calm >= 1) msg.textContent = 'test tokens arrived. lock some above.';
    } catch (e) { msg.textContent = String(e.message).toLowerCase(); btn.disabled = false; btn.textContent = 'get 10,000 test $calm'; }
  }

  function paintPositions() {
    const w = sum?.wallet;
    posWrap.hidden = !me;
    if (!me) return;
    const list = w?.positions || [];
    if (!list.length) { pos.replaceChildren(el('p', 'sk-empty', 'no positions yet. lock some test $calm above.')); return; }
    const ol = el('ol', 'sk-list');
    const hd = el('li', 'sk-li hd');
    for (const t of ['locked', 'lock', 'unlock', 'claimable', 'share', '']) hd.append(el('span', '', t));
    ol.append(hd);
    for (const p of list) {
      const li = el('li', `sk-li${p.unlocked ? ' sk-unl' : ''}`);
      const acts = el('span', 'sk-acts');
      const c = el('button', 'chip sk-claim', 'claim');
      c.type = 'button';
      c.disabled = !(n(p.claimableSol) > 0) || busy;
      c.addEventListener('click', () => review({ kind: 'claim', p }));
      acts.append(c);
      if (p.unlocked) {
        const u = el('button', 'chip sk-unstake', 'unstake');
        u.type = 'button';
        u.disabled = busy;
        u.addEventListener('click', () => review({ kind: 'unstake', p }));
        acts.append(u);
      }
      // each cell names itself, for the stacked layout on phones (the header row is hidden there)
      const cell = (tag, cls, k, v) => { const c = el(tag, cls, v); c.dataset.k = k; return c; };
      li.append(
        cell('b', 'sk-amtc', 'locked', `${fmt(n(p.amount))} $calm`),
        cell('span', '', 'lock', `${p.days} days \u00b7 ${n(p.weight) ?? TIERS[p.tier]?.weight}\u00d7`),
        cell('span', p.unlocked ? 'sk-ok' : '', 'unlock', p.unlocked ? 'unlocked' : day(p.unlock)),
        cell('span', '', 'claimable', solTxt(n(p.claimableSol))),
        cell('span', '', 'share', pct(n(p.share))),
        acts,
      );
      ol.append(li);
    }
    pos.replaceChildren(ol);
    if (n(w.claimableSol) > 0) pos.append(el('p', 'sk-fine', `claimable now, all positions: ${solTxt(n(w.claimableSol))}.`));
  }

  // ---- review, then sign --------------------------------------------------------------------------
  function words(act) {
    if (act.kind === 'stake') {
      const t = TIERS[act.tier];
      return [`lock ${fmt(Number(act.amount) / 10 ** (+sum.decimals || 6))} test $calm for ${t.days} days (${t.weight}\u00d7 weight).`, `unlocks ${day(Date.now() + t.days * 86_400_000)}. no early unstake.`, `network fee ${FEE} sol, plus ${RENT} sol rent for the position, returned when you unstake.`];
    }
    if (act.kind === 'claim') return [`claim ${solTxt(n(act.p.claimableSol))} from the ${act.p.days}-day position of ${fmt(n(act.p.amount))} test $calm.`, 'the tokens stay locked. only the sol moves, to your wallet.', `network fee ${FEE} sol.`];
    return [`unstake ${fmt(n(act.p.amount))} test $calm from the ${act.p.days}-day position.`, `it also pays the ${solTxt(n(act.p.claimableSol))} still claimable and closes the position (its rent comes back).`, `network fee ${FEE} sol.`];
  }
  async function review(spec) {
    if (busy || !me || !sum?.deployed) return;
    const dec = +sum.decimals || 6;
    const act = spec.kind === 'stake'
      ? { kind: 'stake', owner: me.address, amount: toUnits(amt.value, dec), tier, id: BigInt(Date.now()) }
      : { kind: spec.kind, owner: me.address, id: BigInt(spec.p.id), p: spec.p };
    if (act.kind === 'stake' && !act.amount) return;
    if (act.kind === 'stake' && bal && Number(act.amount) / 10 ** dec > bal.calm) { msg.textContent = 'this wallet does not hold that much test $calm.'; return; }
    busy = true; paintPositions(); go.disabled = true;
    msg.textContent = 'checking it against the program (a simulation, nothing is signed)\u2026';
    conf.hidden = true;
    try {
      const rec = { program: sum.program, mint: sum.mint, tokenProgram: sum.tokenProgram };
      pending = MOCK ? { act, units: 23_412 } : await (await tx()).prepare(act, rec);
      pending.rec = rec;
      msg.textContent = '';
      showConfirm(act);
    } catch (e) {
      msg.textContent = String((await tx().then((m) => m.friendly(e)).catch(() => e)).message);
      pending = null;
    } finally { busy = false; updatePreview(); paintPositions(); }
  }
  function showConfirm(act) {
    const ul = el('ul', 'sk-what');
    for (const t of words(act)) ul.append(el('li', '', t));
    const sign = el('button', 'btn primary sk-sign', 'sign in your wallet');
    sign.type = 'button';
    const back = el('button', 'chip sk-back', 'back');
    back.type = 'button';
    back.addEventListener('click', () => { pending = null; conf.hidden = true; });
    sign.addEventListener('click', () => send(sign, back));
    const btns = el('div', 'sk-btns');
    btns.append(back, sign);
    conf.replaceChildren(el('p', 'k', 'you are about to'), ul, el('p', 'sk-sim', `simulated on devnet: it works${pending.units ? `, ${pending.units.toLocaleString('en-US')} compute units` : ''}. your wallet shows the same transaction next.`), btns);
    conf.hidden = false;
    sign.focus();
  }
  async function send(sign, back) {
    if (!pending) return;
    busy = true; sign.disabled = true; back.disabled = true;
    sign.textContent = 'waiting for your wallet\u2026';
    try {
      const sig = MOCK ? await new Promise((r) => setTimeout(() => r('5mockSig1111111111111111111111111111111111111111111111111111111111'), 900))
        : await (await tx()).signAndSend(me, pending, pending.rec, () => { sign.textContent = 'sent. confirming\u2026'; });
      if (MOCK) mock.apply(pending.act);
      const a = el('a', '', 'view it \u2197');
      a.href = explorer(sig); a.target = '_blank'; a.rel = 'noopener';
      const kind = pending.act.kind;
      msg.replaceChildren(`done: ${kind === 'stake' ? 'locked' : kind === 'claim' ? 'claimed' : 'unstaked'}. `, a);
      conf.hidden = true; pending = null;
      if (kind === 'stake') amt.value = '';
      await summary(); balances();
    } catch (e) {
      msg.textContent = String((await tx().then((m) => m.friendly(e)).catch(() => e)).message);
      sign.disabled = false; back.disabled = false; sign.textContent = 'sign in your wallet';
    } finally { busy = false; updatePreview(); paintPositions(); }
  }
  // ---- test mode ----------------------------------------------------------------------------------
  const mock = {
    positions: [{ position: 'Pos1', id: '1734700000001', amount: '12000', amountRaw: '12000000000', tier: 1, days: 30, weight: 1.5, start: '2026-12-01T10:00:00Z', unlock: '2026-12-31T10:00:00Z', unlocked: false, claimableSol: '0.0421', share: 0.084 },
      { position: 'Pos2', id: '1734700000002', amount: '3000', amountRaw: '3000000000', tier: 0, days: 7, weight: 1, start: '2026-12-10T10:00:00Z', unlock: '2026-12-17T10:00:00Z', unlocked: true, claimableSol: '0.0093', share: 0.014 }],
    total: 200_000,
    summary() {
      const funded = /unfunded/.test(location.search) ? '0' : '3.5';
      return { ok: true, cluster: 'devnet', deployed: true, testMint: true, program: 'stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr', mint: 'Mint111111111111111111111111111111111111111', tokenProgram: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', decimals: 6,
        totalStaked: String(this.total), weightedStake: String(this.total * 1.6), positions: 14, fundedSol: funded, claimedSol: funded === '0' ? '0' : '1.12', unclaimedSol: '2.38',
        tiers: TIERS, ...(me ? { wallet: { address: me.address, staked: '15000', claimableSol: '0.0514', share: 0.098, positions: this.positions } } : {}) };
    },
    apply(act) {
      if (act.kind === 'stake') { const a = Number(act.amount) / 1e6; this.total += a; this.positions.unshift({ position: 'PosN', id: String(act.id), amount: String(a), tier: act.tier, days: TIERS[act.tier].days, weight: TIERS[act.tier].weight, unlock: new Date(Date.now() + TIERS[act.tier].days * 86_400_000).toISOString(), unlocked: false, claimableSol: '0', share: 0.05 }); }
      else if (act.kind === 'claim') act.p.claimableSol = '0';
      else { this.positions = this.positions.filter((p) => p !== act.p); this.total -= Number(act.p.amount); }
    },
  };

  summary().catch((e) => { stats.replaceChildren(stat('status', 'not answering', String(e.message).toLowerCase())); });
}

const root = document.getElementById('stake-app');
if (root) mountStake(root);
