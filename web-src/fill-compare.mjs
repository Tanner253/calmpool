// What this exact size receives here and on pumpswap, under the swap card's quote. A reader, nothing more: it
// watches the card's finished output (#q-out), reads the side and the amount as they stand, asks the pool for
// the same quote again and paints #bf. The card (trade.mjs) never waits for it and takes nothing from it.
import { $, num, tinySol } from './ui.mjs';
import { readAmount } from './amount.mjs';
import { pumpLive } from './pump-live.mjs';
import { poolAge, LATE_S, WAIT_S } from './health.mjs';
import { feePct } from './fee-format.mjs';
import { compareFill, ammBps, pctOf, ageOf, PUMP_LATE } from './best-fill.mjs';

/** graduated: the coin trades on pumpswap, so there is a pool to compare with (never in the demo). */
export function fillCompare(src, { demo, graduated, decA = 6, decB = 9 }) {
  const box = $('bf');
  if (!box) return;
  const pump = !demo && graduated ? pumpLive() : null;
  const TK = demo && src.replay ? src.replay.coin.symbol.toLowerCase() : 'calm';
  const bps = (x) => feePct(x * 100, 2);
  const amountOut = (raw, dir) => (dir === 'b2a' ? `${num(Number(raw) / 10 ** decA)} ${TK}` : tinySol(Number(raw) / 10 ** decB, (v) => `${num(v, 4)} sol`));
  const put = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
  const say = (t, cls = '') => { $('bf-say').className = `bf-say ${cls}`; put('bf-say', t); };
  const row = (k, amount, w, tag, best) => {
    put(`bf-${k}-n`, amount); put(`bf-${k}-t`, tag);
    $(`bf-${k}`).classList.toggle('best', Boolean(best));
    $(`bf-${k}-bar`).style.setProperty('--w', w.toFixed(4));
  };

  let q = null; // the card's quote as last shown: { dir, amt, r, behind }, or why there is none
  function read() {
    const buy = document.querySelector('#swap .seg [data-side="buy"]')?.getAttribute('aria-pressed') !== 'false', dir = buy ? 'b2a' : 'a2b';
    const amt = readAmount($('amt').value, buy ? decB : decA).raw;
    if (!amt || !src.rule) { q = { none: 'enter an amount to compare what you receive.' }; return; }
    const r = src.quote(dir, amt);
    // the pool gives nothing for dust as well as for more than it can take
    if (!r) { q = { none: amt < (buy ? src.pool.rb : src.pool.ra) / 1000n ? 'too small to quote.' : 'more than this pool can fill.' }; return; }
    // sold right behind a panic of the same size, the same sell pays more here: said beside the fees
    const first = buy ? null : src.quote('a2b', amt), again = first && src.quote('a2b', amt, first.pool, src.slotNow() + 2n);
    q = { dir, amt, r, behind: again && again.fee > r.fee * 1.5 ? ` the same sell right after another this size pays ${bps(again.fee / 100)} here.` : '' };
  }
  function paint() {
    if (q.none) {
      box.dataset.state = 'empty';
      row('calm', '·', 0, ''); row('ps', '·', 0, '');
      say(q.none); put('bf-fees', ''); put('bf-src', ''); $('bf-link').hidden = true;
      return;
    }
    const { dir, amt, r, behind } = q, mine = amountOut(r.out, dir), what = dir === 'b2a' ? `$${TK}` : 'sol';
    // the pool this quote ran on may itself be an old read: once the light says it is not answering, no comparison
    const calmAge = poolAge(src), calmOld = calmAge >= WAIT_S;
    const amm = calmOld ? null : pump?.now() ?? null;
    const c = amm ? compareFill({ dir, amount: amt, calmOut: r.out, amm }) : null;
    if (!c) {
      const why = !pump ? 'none' : calmOld || pump.why() === 'old' ? 'stale' : pump.why() === 'loading' ? 'loading' : amm ? 'size' : 'error';
      box.dataset.state = why;
      row('calm', mine, 1, ''); row('ps', why === 'loading' ? 'reading…' : 'not compared', 0, '');
      say(why === 'none' ? 'this pool is not compared with pumpswap.' : why === 'loading' ? 'reading pumpswap\u2019s pool…'
        : why === 'stale' ? `${calmOld ? 'calm\u2019s pool' : 'pumpswap'} was last read ${ageOf(calmOld ? calmAge : pump.age())} ago. that is too old to compare.`
          : why === 'size' ? 'pumpswap cannot fill this size, so there is nothing to compare.'
            : 'pumpswap\u2019s price could not be read, so this trade is not compared.');
      put('bf-fees', `fee here: ${bps(r.fee / 100)}, inside the number above.${behind}`); put('bf-src', '');
      $('bf-link').hidden = why === 'none' || why === 'loading' || why === 'size';
      return;
    }
    box.dataset.state = 'ok';
    const top = Math.max(Number(c.calm), Number(c.ps)), more = `+${pctOf(c.pct)}`;
    row('calm', mine, Number(c.calm) / top, c.better === 'calm' ? more : '', c.better === 'calm');
    row('ps', amountOut(c.ps, dir), Number(c.ps) / top, c.better === 'pumpswap' ? more : '', c.better === 'pumpswap');
    const late = calmAge >= LATE_S, old = late ? calmAge : pump.age() > PUMP_LATE ? pump.age() : 0, when = old ? `at the last read, ${ageOf(old)} ago` : 'right now';
    if (c.better === 'pumpswap') say(`pumpswap gives about ${pctOf(c.pct)} more ${what} for this size ${when}.`, 'hot');
    else if (c.better === 'calm') say(`calm gives about ${pctOf(c.pct)} more ${what} for this size ${when}.`, 'good');
    else say(`calm and pumpswap give about the same for this size ${when}.`);
    $('bf-link').hidden = c.better !== 'pumpswap';
    put('bf-fees', `fees inside these numbers: calm ${bps(r.fee / 100)}, pumpswap ${bps(ammBps(amm))}.${behind}`);
    put('bf-src', `an estimate, after each venue\u2019s fee and price impact, before network fees. ${late ? `calm\u2019s pool read ${ageOf(calmAge)} ago, ` : ''}pumpswap read ${ageOf(pump.age())} ago, its last trade ${ageOf(Date.now() / 1000 - pump.body.pool.t)} ago.`);
  }
  // the card writes #q-out on every quote, and this runs after the code that wrote it has finished
  new MutationObserver(() => { read(); paint(); }).observe($('q-out'), { childList: true });
  read(); paint();
  pump?.on(paint);
}
