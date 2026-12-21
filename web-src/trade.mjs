// the swap card and the deposit card. Both quote with the pool's real math against the pool as it
// stands (the demo's or the chain's). In demo mode they send nothing. Live, the wallet code loads
// on first use (wallet-entry.mjs) and every transaction is simulated and checked before signing.
import { readAmount } from './amount.mjs';
import { $, pct, num, el, tinySol } from './ui.mjs';
import { PANIC_PPM } from './sim.mjs';
import PUMP from './pump-fees.json';
import { addLiquidity, removeLiquidity, sharesPart } from '../client/math.mjs';
import { splitPosition } from '../site-src/position.mjs';
import { SITE } from './site.mjs';

// a fee in basis points as a percent, to the basis point: pumpswap's 125 reads 1.25%, not 1.3%
const bpsPct = (bps) => `${Number((bps / 100).toFixed(2))}%`;

// pump.fun's fee for a coin at a market cap: the tier rule of client/pumpmath.mjs curveFeeBps and
// client/pumpswapmath.mjs ammFeeBps, on tiers read from mainnet (tools/calm-pump-fees.mjs)
function tierBps(v, mcapLamports) {
  const ts = v.tiers;
  if (!ts.length) return v.fallbackBps;
  let f = ts[0].bps;
  if (mcapLamports >= Number(ts[0].mcapLamports)) for (const t of ts.slice().reverse()) if (mcapLamports >= Number(t.mcapLamports)) { f = t.bps; break; }
  return f;
}

export function trade(src, DEP, { demo, toast }) {
  const DEVNET = DEP.cluster === 'devnet';
  const RPC = `${location.origin}/api/rpc`;
  const DEC_A = Number(DEP.decimalsA ?? 6), DEC_B = Number(DEP.decimalsB ?? 9);
  // a replay's pool holds another coin: its amounts carry that coin's name, never calm's
  const TK = demo && src.replay ? src.replay.coin.symbol.toLowerCase() : 'calm';
  if (TK !== 'calm') for (const u of document.querySelectorAll('#unit-out')) u.textContent = TK;
  let side = 'buy', wallet = null, busy = false, last = null, W = null, lastImp = 0;
  /* global __CALM_GRADUATED__ */
  // the venue a buyer would use instead: pump.fun's curve until the coin graduates, then PumpSwap
  const GRAD = typeof __CALM_GRADUATED__ !== 'undefined' && __CALM_GRADUATED__;
  const REF = GRAD ? ['ps', 'pumpswap'] : ['pc', 'the pump curve'];
  // graduated: the curve is closed, so its row goes (the pages carry it for the time before)
  if (GRAD) for (const r of document.querySelectorAll('.vs-row.pc')) r.remove();
  const walletMod = async () => (W ||= await import('./wallet-entry.mjs'));

  let why = '', depWhy = ''; // what is wrong with the amount in each box, in a few words
  const status = (t, cls = '', s = $('st')) => { s.className = `status ${cls}`; s.textContent = t; };
  // the hint under the box comes and goes with the amount; a trade's own message is left alone
  const hint = (t, s) => { if (t) status(`${t}.`, 'bad', s); else if (s.dataset.hint && s.textContent === s.dataset.hint) status('', '', s); s.dataset.hint = t ? `${t}.` : ''; };

  /* ── swap ── */
  function quote() {
    const read = readAmount($('amt').value, side === 'buy' ? DEC_B : DEC_A), amt = read.raw;
    why = read.why; hint(why, $('st'));
    last = null;
    const out = $('q-out'), fee = $('q-fee'), rate = $('q-rate');
    if (!amt || !src.rule) { out.textContent = '0'; fee.textContent = '·'; rate.textContent = '·'; fee.className = ''; setGo(); return; }
    const dir = side === 'buy' ? 'b2a' : 'a2b';
    const r = src.quote(dir, amt);
    if (!r) { out.textContent = 'too large for the pool'; fee.textContent = '·'; setGo(); return; }
    const slip = BigInt(document.querySelector('[data-slip][aria-pressed="true"]')?.dataset.slip || '100');
    last = { dir, amountIn: amt, out: r.out, minOut: (r.out * (10000n - slip)) / 10000n, fee: r.fee };
    {
      // price impact: how far short of the pool's spot price this fills, leaving the fee out
      const p0 = src.pool;
      const ideal = dir === 'b2a' ? (Number(amt) * Number(p0.ra)) / Number(p0.rb) : (Number(amt) * Number(p0.rb)) / Number(p0.ra);
      const imp = Math.max(0, 1 - Number(r.out) / (ideal * (1 - r.fee / 1e6)));
      const ie = $('q-impact');
      if (ie) {
        ie.textContent = imp < 0.0001 ? '< 0.01%' : `${(imp * 100).toFixed(2)}%${imp > 0.01 ? ' · this pool is still shallow' : ''}`;
        ie.className = imp > 0.02 ? 'hot' : '';
        ie.parentElement.classList.toggle('pro-only', imp <= 0.01);
      }
      lastImp = imp;
      const me = $('q-min'); if (me) me.textContent = side === 'buy' ? `${num(Number(last.minOut) / 10 ** DEC_A)} ${TK}` : `${num(Number(last.minOut) / 10 ** DEC_B, 4)} sol`;
    }
    out.textContent = side === 'buy' ? num(Number(r.out) / 10 ** DEC_A) : num(Number(r.out) / 10 ** DEC_B, 4);
    // the fee on this trade, in sol either way: a sell's fee is taken in $calm, priced at the pool's rate
    const p1 = src.pool, solPerTok = (Number(p1.rb) / 10 ** DEC_B) / (Number(p1.ra) / 10 ** DEC_A);
    const feeSol = side === 'buy' ? Number(r.feeAmt) / 10 ** DEC_B : (Number(r.feeAmt) / 10 ** DEC_A) * solPerTok;
    fee.textContent = `${pct(r.fee)} (≈ ${tinySol(feeSol, (v) => `${num(v, v < 1 ? 4 : 2)} sol`)})`;
    fee.className = r.fee >= PANIC_PPM ? 'hot' : '';
    // live, on a young pool (a costly quote, or under 100 sol deep): say why, once, under the fee
    {
      let y = $('q-young');
      const young = !demo && (r.fee > 4000 || Number(src.pool.rb) / 1e9 < 100);
      if (young && !y) {
        y = document.createElement('p'); y.id = 'q-young'; y.className = 'q-young small';
        const a = document.createElement('a'); a.href = location.pathname === '/' ? '#liquidity' : '/#liquidity'; a.textContent = 'young pool: fees run higher until it deepens.';
        a.addEventListener('click', () => document.getElementById('swap')?.open && document.getElementById('swap').close());
        y.append(a); fee.closest('dl').after(y);
      }
      if (y) y.hidden = !young;
    }
    const p = src.priceSolPerCoin();
    rate.textContent = `1 sol = ${num(1 / p)} ${TK}`;
    vs(r, dir, amt, p);
    setGo();
  }
  // here vs pump: the fee on this exact trade on calm, on PumpSwap, and on pump.fun's curve
  const SUPPLY = Number(DEP.supplyA || '1000000000000000') / 10 ** DEC_A;
  function vs(r, dir, amt, px) {
    const box = $('vs-calm');
    if (!box) return;
    const sizeSol = dir === 'b2a' ? Number(amt) / 10 ** DEC_B : (Number(amt) / 10 ** DEC_A) * px;
    const mcapLamports = px * SUPPLY * 1e9;
    const rows = [['calm', r.fee / 100], ['ps', tierBps(PUMP.pumpswap, mcapLamports)], ...(GRAD ? [] : [['pc', tierBps(PUMP.curve, mcapLamports)]])];
    const max = Math.max(100, ...rows.map((x) => x[1]));
    for (const [k, bps] of rows) {
      const bar = $(`vs-${k}-bar`), txt = $(`vs-${k}`);
      bar.style.setProperty('--w', Math.max(0.015, bps / max).toFixed(3));
      txt.textContent = `${bpsPct(bps)} · ${num((sizeSol * bps) / 1e4, 4)} sol`;
    }
    // the same sell, right behind a panic of the same size: what a panicker pays here
    const pr = $('vs-pn-row');
    let panicBps = null;
    if (pr) {
      if (dir === 'a2b') {
        const first = src.quote('a2b', amt);
        const again = first && src.quote('a2b', amt, first.pool, src.slotNow() + 2n);
        if (again) panicBps = again.fee / 100;
      }
      pr.hidden = panicBps === null;
      if (panicBps !== null) {
        $('vs-pn-bar').style.setProperty('--w', Math.max(0.015, panicBps / Math.max(max, panicBps)).toFixed(3));
        $('vs-pn').textContent = `${bpsPct(panicBps)} · ${num((sizeSol * panicBps) / 1e4, 4)} sol`;
        if (panicBps > max) for (const [k, bps] of rows) $(`vs-${k}-bar`).style.setProperty('--w', Math.max(0.015, bps / panicBps).toFixed(3));
      }
    }
    // fee against fee only: price impact is not in this comparison, and on a shallow pool it can matter more
    const calmBps = rows[0][1], refBps = rows.find((x) => x[0] === REF[0])[1];
    $('vs-calm-bar').parentElement.parentElement.classList.toggle('hot', r.fee >= PANIC_PPM);
    const say = $('vs-say');
    const what = dir === 'b2a' ? 'buy' : r.fee >= PANIC_PPM ? 'panic sell' : 'sell';
    if (calmBps < refBps && panicBps !== null && panicBps > refBps) { say.className = 'vs-say both'; say.textContent = `lower fee here today. sell it right behind a panic and the fee is ${(panicBps / 100).toFixed(1)}% here, more than ${REF[1]}. that's the point: it stays in the pool for its liquidity providers.`; }
    // a trade that moves a shallow pool: the impact can cost more than any fee saved
    else if (calmBps < refBps && lastImp > 0.01) { say.className = 'vs-say hot'; say.textContent = `lower fee here, but this trade moves this still-shallow pool ${(lastImp * 100).toFixed(lastImp < 0.1 ? 1 : 0)}%: the price impact can cost more than the fee saved.`; }
    else if (calmBps < refBps) { say.className = 'vs-say good'; say.textContent = `lower fee here: ${num((sizeSol * (refBps - calmBps)) / 1e4, 4)} sol less in fees than ${REF[1]}'s fee at this size. price impact not included.`; }
    else { say.className = 'vs-say hot'; say.textContent = `this ${what} pays a higher fee here right now.${what === 'panic sell' ? " that's the point: the fee stays in the pool for its liquidity providers." : ''}`; }
    $('vs-src').textContent = GRAD
      ? `pumpswap fee: pump's fee config on chain, as of ${PUMP.asOf}, at this market cap.`
      : `pump fees: pump.fun's fee config on chain, as of ${PUMP.asOf}, at this market cap. pump.fun curve applies only before the coin graduates.`;
  }
  function setGo() {
    const go = $('go');
    if (demo) { go.textContent = last ? (side === 'buy' ? `buy ${TK}` : `sell ${TK}`) : why || 'enter an amount'; go.disabled = !last; return; }
    if (!wallet) { go.textContent = 'connect wallet'; go.disabled = busy; return; }
    go.textContent = busy ? 'working…' : why || (side === 'buy' ? 'buy calm' : 'sell calm');
    go.disabled = busy || !last;
  }
  for (const b of document.querySelectorAll('[data-side]')) {
    b.onclick = () => {
      side = b.dataset.side;
      for (const o of document.querySelectorAll('[data-side]')) o.setAttribute('aria-pressed', String(o === b));
      $('unit').textContent = side === 'buy' ? 'sol' : TK;
      $('unit-out').textContent = side === 'buy' ? TK : 'sol';
      $('amt').value = side === 'buy' ? '1' : '50000';
      quote();
    };
  }
  $('amt').addEventListener('input', quote);
  for (const b of document.querySelectorAll('[data-slip]')) b.onclick = () => { for (const o of document.querySelectorAll('[data-slip]')) o.setAttribute('aria-pressed', String(o === b)); quote(); };
  for (const b of document.querySelectorAll('[data-amt]')) b.onclick = () => { $('amt').value = b.dataset.amt; side === 'buy' || document.querySelector('[data-side="buy"]').click(); $('amt').value = b.dataset.amt; quote(); };

  async function connect(box = $('wallets'), st = $('st'), back = '/#swap') {
    let m;
    try { m = await walletMod(); } catch { status('could not load the wallet code. reload to try again.', 'bad', st); return; }
    const found = m.walletsFor(DEVNET ? 'solana:devnet' : 'solana:mainnet');
    box.replaceChildren();
    for (const w of found) {
      const b = el('button', 'chip', w.name.toLowerCase()); b.type = 'button';
      b.onclick = async () => { try { wallet = await m.connectStandard(w); done(); } catch (e) { status(String(e.message || e).toLowerCase(), 'bad', st); } };
      box.append(b);
    }
    if (DEVNET) { const b = el('button', 'chip', 'test wallet (devnet)'); b.type = 'button'; b.onclick = () => { wallet = m.connectBurner(); done(); }; box.append(b); }
    if (!found.length && !DEVNET) {
      // a phone browser (or x's and telegram's) has no wallet in it: open this page inside the wallet app
      const to = encodeURIComponent(location.origin + back), ref = encodeURIComponent(location.origin);
      for (const [t, h] of [['open in phantom', `https://phantom.app/ul/browse/${to}?ref=${ref}`], ['open in solflare', `https://solflare.com/ul/v1/browse/${to}?ref=${ref}`]]) {
        const a = el('a', 'chip', t); a.href = h; a.rel = 'noopener'; box.append(a);
      }
      const c = el('button', 'chip', 'copy ca'); c.type = 'button';
      c.onclick = async () => { try { await navigator.clipboard.writeText(DEP.mintA); status('ca copied.', 'ok', st); } catch { status(DEP.mintA, '', st); } };
      box.append(c);
      box.hidden = false;
      box.scrollIntoView({ block: 'nearest' });
      status('open this page in your wallet app to buy here.', '', st);
      return;
    }
    box.hidden = false;
    status(found.length ? 'pick a wallet.' : 'no wallet found here. a test wallet works on devnet.', '', st);
    function done() { box.hidden = true; box.replaceChildren(); status('', '', st); showWho(); quote(); depQuote(); getBal(); loadPos(); }
  }
  async function showWho() {
    const who = $('who');
    if (!wallet) { who.textContent = ''; return; }
    who.textContent = `${wallet.burner ? 'test wallet' : wallet.kind.toLowerCase()} ${wallet.publicKey.slice(0, 4)}…${wallet.publicKey.slice(-4)}`;
    try {
      const m = await walletMod();
      const b = await m.balances(RPC, wallet.publicKey);
      bal = b; depGo(); // the add card reads the same balances
      who.textContent += ` · ${b.sol.toFixed(3)} sol · ${Math.floor(b.a).toLocaleString('en-US')} calm`;
      if (DEVNET && b.sol < 0.01) {
        const btn = el('button', 'chip', 'get test coins'); btn.type = 'button';
        btn.onclick = async () => {
          status('asking the faucet…');
          try {
            const r = await fetch('/api/faucet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: wallet.publicKey }) });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'the faucet said no.');
            status(`sent: ${j.note}.`, 'ok'); showWho();
          } catch (e) { status(String(e.message || e).toLowerCase(), 'bad'); }
        };
        who.append(' ', btn);
      }
    } catch {}
  }
  async function send(prepare, after, s = $('st')) {
    busy = true; setGo(); lpButtons();
    try {
      const m = await walletMod();
      status(wallet.burner ? 'signing…' : 'check your wallet…', '', s);
      const prepared = await prepare(m);
      const sig = await m.signAndSend({ rpc: RPC, wallet, prepared, onSent: () => status('sent. waiting for the chain…', '', s) });
      s.className = 'status ok';
      s.textContent = 'done. ';
      const a = el('a', '', 'view it'); a.href = `https://explorer.solana.com/tx/${sig}${DEVNET ? '?cluster=devnet' : ''}`; a.target = '_blank'; a.rel = 'noopener';
      s.append(a);
      await src.refresh?.(); after?.(); showWho();
    } catch (e) {
      status(String(e.message || e).split('\n')[0].toLowerCase().replace(/get test tokens/g, 'get test coins'), 'bad', s);
    } finally { busy = false; setGo(); lpButtons(); }
  }
  $('go').onclick = () => {
    if (demo) { toast('demo mode: this quote is real math on the demo pool. nothing is sent.'); return; }
    if (!wallet) return connect();
    if (!last || busy) return;
    send((m) => m.prepareSwap({ rpc: RPC, wallet, dir: last.dir, amountIn: last.amountIn, minOut: last.minOut }), quote);
  };

  /* ── liquidity: add · withdraw · your position ── */
  // pool shares carry 9 decimals; quotes use the program's own rounding (client/math.mjs, as core/src/pool.rs)
  const shN = (raw) => Number(raw) / 1e9, solN = (raw) => Number(raw) / 10 ** DEC_B, calmN = (raw) => Number(raw) / 10 ** DEC_A;
  const solT = (x) => `${num(x, Math.abs(x) >= 1 ? 2 : 4)} sol`;
  const pctTxt = (x) => (x >= 0.0001 ? `${(x * 100).toFixed(x >= 0.01 ? 2 : 3)}%` : '<0.01%');
  let dep = null, bal = null, pos = null, out = null, outPct = 50;
  const lpButtons = () => { depGo(); outGo(); };
  // demo: one example holding on the simulated pool (added when $calm was 20% higher, about 3% of fees ago)
  function demoPos() {
    const p = src.pool;
    if (!p) return null;
    const shares = p.supply / 200n, P = Number(p.rb) / Number(p.ra), P0 = P * 1.2;
    const inv = (Number(shares) * Math.sqrt(Number(p.ra) * Number(p.rb))) / Number(p.supply) / 1.03;
    return { shares, basisA: BigInt(Math.round(inv / Math.sqrt(P0))), basisB: BigInt(Math.round(inv * Math.sqrt(P0))), inv, adds: 1, events: 1, complete: true };
  }
  async function getBal() {
    if (demo || !wallet) { bal = null; depGo(); return; }
    try { bal = await (await walletMod()).balances(RPC, wallet.publicKey); } catch { bal = null; }
    depGo();
  }
  async function loadPos() {
    if (demo) pos = demoPos();
    else if (!wallet) pos = null;
    else {
      try { pos = await (await walletMod()).position(RPC, wallet.publicKey); status('', '', $('pos-st')); }
      catch (e) { pos = null; status(String(e.message || e).split('\n')[0].toLowerCase(), 'bad', $('pos-st')); }
    }
    paintPos(); outQuote();
  }
  const afterLp = () => { getBal(); loadPos(); depQuote(); };

  // add: sol plus the matching $calm, at the pool's ratio
  function depQuote() {
    if (!$('dep-amt')) return;
    const read = readAmount($('dep-amt').value, DEC_B), amt = read.raw, p = src.pool;
    depWhy = read.why; hint(depWhy, $('dep-st'));
    dep = null;
    const blank = () => { for (const id of ['dep-pair', 'dep-sh', 'dep-share', 'dep-day']) $(id).textContent = '·'; depGo(); };
    if (!amt || !p) return blank();
    const coins = (amt * p.ra + p.rb - 1n) / p.rb;
    const maxA = coins + coins / 100n; // 1% room for the price to move before it lands
    const q = addLiquidity({ ra: p.ra, rb: p.rb, supply: p.supply }, maxA, amt);
    if (!q) return blank();
    const share = Number(q.shares) / Number(p.supply + q.shares);
    const st = src.stats(), least = st.complete === false ? 'at least ' : '';
    dep = { maxA, maxB: amt, minShares: (q.shares * 98n) / 100n, needA: q.aIn };
    $('dep-pair').textContent = `${num(solN(q.bIn), 4)} sol + ${num(calmN(q.aIn))} $${TK}`;
    $('dep-sh').textContent = `${num(shN(q.shares), 4)} pool shares`;
    $('dep-share').textContent = pctTxt(share);
    $('dep-day').textContent = `≈ ${least}${num(st.fees * share, 4)} sol${demo ? ' (demo)' : ''}`;
    depGo();
  }
  function depGo() {
    const b = $('dep-go');
    if (!b) return;
    $('dep-all').hidden = demo || !wallet || !(bal?.a > 0);
    // the wallet has to hold the $calm side: say so plainly, before any simulation
    let short = '';
    if (!demo && wallet && bal && dep) {
      if (!(bal.a > 0)) short = 'this wallet holds no $calm yet. buy some first, then add.';
      else if (bal.a < calmN(dep.needA)) short = `this needs ${num(calmN(dep.needA))} $calm and your wallet has ${num(bal.a)}. buy $calm first or enter less sol.`;
    }
    $('dep-short').hidden = !short; $('dep-short-t').textContent = short;
    if (demo) { b.textContent = dep ? 'add liquidity' : depWhy || 'enter an amount'; b.disabled = !dep; return; }
    if (!SITE.addOpen) { b.textContent = 'adding opens after the launch checks'; b.disabled = true; $('dep-gate').hidden = false; return; }
    if (!wallet) { b.textContent = 'connect wallet'; b.disabled = busy; return; }
    b.textContent = busy ? 'working…' : depWhy || 'add liquidity'; b.disabled = busy || !dep || Boolean(short);
  }
  $('dep-amt')?.addEventListener('input', depQuote);
  if ($('dep-all')) $('dep-all').onclick = () => {
    const p = src.pool;
    if (!p || !(bal?.a > 0)) return;
    // the sol that matches the whole $calm balance, less the 1% room
    const calmRaw = BigInt(Math.floor(bal.a * 10 ** DEC_A)), solRaw = (calmRaw * p.rb * 100n) / (p.ra * 101n);
    $('dep-amt').value = String(Math.floor(solN(solRaw) * 1e4) / 1e4);
    depQuote();
  };
  if ($('dep-go')) $('dep-go').onclick = () => {
    if (demo) { toast('demo mode: nothing is sent. after launch this button adds your sol and $calm to the real pool and gives you pool shares.'); return; }
    // the card's own wallet chips and status sit beside it, not in the closed swap sheet
    if (!wallet) return connect($('dep-wallets'), $('dep-st'), '/#liquidity');
    if (!dep || busy || !SITE.addOpen) return;
    send((m) => m.prepareAction({ rpc: RPC, wallet, action: { kind: 'add', maxA: dep.maxA, maxB: dep.maxB, minShares: dep.minShares } }), () => { $('dep-amt').value = ''; afterLp(); }, $('dep-st'));
  };

  // withdraw: a part of your shares, both coins back at the pool's mix
  function outQuote() {
    if (!$('out-go')) return;
    for (const c of document.querySelectorAll('#out-pct [data-pct]')) c.setAttribute('aria-pressed', String(Number(c.dataset.pct) === outPct));
    const p = src.pool, held = pos?.shares ?? 0n;
    out = null;
    const q = p && held ? removeLiquidity({ ra: p.ra, rb: p.rb, supply: p.supply }, sharesPart(held, outPct)) : null;
    if (!q) { $('out-get').textContent = '·'; $('out-left').textContent = pos ? num(shN(held), 4) : '·'; outGo(); return; }
    const shares = sharesPart(held, outPct);
    out = { shares, minA: (q.aOut * 98n) / 100n, minB: (q.bOut * 98n) / 100n };
    $('out-get').textContent = `about ${solT(solN(q.bOut))} + ${num(calmN(q.aOut))} $${TK}${demo ? ' (demo)' : ''}`;
    $('out-left').textContent = num(shN(held - shares), 4);
    outGo();
  }
  function outGo() {
    const b = $('out-go');
    if (!b) return;
    if (demo) { b.textContent = 'withdraw'; b.disabled = !out; return; }
    if (!wallet) { b.textContent = 'connect wallet'; b.disabled = busy; return; }
    b.textContent = busy ? 'working…' : pos && !pos.shares ? 'no pool shares in this wallet' : 'withdraw';
    b.disabled = busy || !out;
  }
  for (const c of document.querySelectorAll('#out-pct [data-pct]')) c.onclick = () => { outPct = Number(c.dataset.pct); outQuote(); };
  if ($('out-go')) $('out-go').onclick = () => {
    if (demo) { toast('demo mode: nothing is sent. after launch this takes your part of both coins out of the real pool.'); return; }
    if (!wallet) return connect($('out-wallets'), $('out-st'), '/#liquidity');
    if (!out || busy) return;
    send((m) => m.prepareAction({ rpc: RPC, wallet, action: { kind: 'remove', ...out } }), afterLp, $('out-st'));
  };

  // your position: worth now, what you put in, fees earned and the price effect (site-src/position.mjs)
  function paintPos() {
    if (!$('pos-rows')) return;
    const p = src.pool, has = Boolean(pos && pos.shares > 0n);
    $('pos-go').hidden = demo || Boolean(wallet);
    $('pos-empty').hidden = !(pos && !has);
    $('pos-rows').hidden = !has;
    $('pos-note').hidden = true;
    const sp = has && p ? splitPosition(pos, p) : null;
    if (!sp) return;
    const d = demo ? ' (demo)' : '', part = Number(pos.shares) / Number(p.supply);
    $('pos-part').textContent = pctTxt(part);
    $('pos-now').textContent = `${solT(solN((pos.shares * p.rb) / p.supply))} + ${num(calmN((pos.shares * p.ra) / p.supply))} $${TK} ≈ ${solT(solN(sp.now))}${d}`;
    $('pos-held').textContent = `${solT(solN(sp.held))}${d}`;
    for (const r of document.querySelectorAll('#pos-rows .pos-x')) r.hidden = !sp.exact;
    $('pos-note').hidden = sp.exact;
    if (sp.exact) {
      $('pos-fees').textContent = `≈ ${solT(solN(sp.fees))}${d}`;
      $('pos-move').textContent = `${solN(sp.priceMove) <= -5e-5 ? '−' : ''}${solT(Math.abs(solN(sp.priceMove)))}${d}`;
    }
  }
  if ($('pos-go')) $('pos-go').onclick = () => connect($('pos-wallets'), $('pos-st'), '/#liquidity');
  if ($('lp-mint-s') && DEP.lpMint) {
    $('lp-mint-s').textContent = `${DEP.lpMint.slice(0, 4)}…${DEP.lpMint.slice(-4)}`;
    $('lp-mint-c').onclick = async () => { try { await navigator.clipboard.writeText(DEP.lpMint); status('share token address copied.', 'ok', $('pos-st')); } catch { status(DEP.lpMint, '', $('pos-st')); } };
  }
  function lpShow(k) {
    for (const t of document.querySelectorAll('[data-lp]')) { const on = t.dataset.lp === k; t.setAttribute('aria-pressed', String(on)); t.setAttribute('aria-selected', String(on)); }
    for (const [id, kk] of [['lp-p-add', 'add'], ['lp-p-out', 'out'], ['lp-p-pos', 'pos']]) $(id).hidden = kk !== k;
    if (k !== 'add') loadPos();
  }
  for (const t of document.querySelectorAll('[data-lp]')) t.onclick = () => lpShow(t.dataset.lp);

  quote(); depQuote(); if (demo) loadPos();
  return { requote() { if (!busy) { quote(); depQuote(); outQuote(); paintPos(); } } };
}
