// the "right now" strip: what a small buy and a small sell pay at this moment, each with a plain
// verdict and a comparison with a normal flat-fee pool. One reading feeds it: src.feesNow(), the
// same one the fee gauge, the dock and the market header use. Nothing is shown until that reading
// exists, and the demo never shows it.
import { el } from './ui.mjs';
import { feePct } from './fee-format.mjs';
import { light, markPage, whenText } from './health.mjs';

// a normal flat-fee dex pool charges 0.25% on every trade (raydium's standard pools)
export const FLAT_PPM = 2500;
export const PANIC_PPM = 10_000;
const fmtX = (x) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1));

// the words for one side: its tone (calm, even, warm, hot), a verdict and the comparison
export function verdict(ppm, side, feeMin = 0) {
  const r = ppm / FLAT_PPM;
  // the fee only: a lower fee is not a better price, so nothing here says cheaper
  const vs = r < 0.95 ? `a 0.25% pool's fee is ~${fmtX(1 / r)}x this` : r > 1.05 ? `~${fmtX(r)}x a 0.25% pool's fee` : 'about the same as a 0.25% pool';
  if (ppm >= PANIC_PPM) return { tone: 'hot', word: side === 'sell' ? 'panic pricing' : 'chase pricing', vs };
  if (feeMin && ppm <= feeMin * 1.15) return { tone: 'calm', word: 'about the lowest it charges', vs };
  if (r < 0.95) return { tone: 'calm', word: 'a lower fee than a normal dex', vs };
  if (r <= 1.05) return { tone: 'even', word: 'about a normal dex fee', vs };
  return { tone: 'warm', word: 'a higher fee than a normal dex', vs };
}

// each box is built once and updated in place: the light in its heading can hold focus or be open.
// `health` (src.health, live only) says how old the reading is; past 30 s the words say so too
const boxes = new WeakMap();
// under the hero's big number, which already shows the sell fee: the verdict on it, and the buy side in a line
function buildVerdict(box) {
  const head = el('div', 'nf-vh'), word = el('b'), vs = el('p', 'nf-vt'), lamp = light();
  head.append(word, lamp.el);
  box.replaceChildren(head, vs);
  box.hidden = false;
  const b = { word, vs, lamp, key: '' };
  boxes.set(box, b);
  return b;
}
function build(box) {
  const head = el('div', 'nf-h'), say = el('span', 'nf-say'), row = el('div', 'nf-row'), lamp = light();
  say.setAttribute('aria-live', 'off'); // its age ticks
  head.append(say, lamp.el);
  box.replaceChildren(head, row);
  box.hidden = false;
  const b = { say, row, lamp, key: '' };
  boxes.set(box, b);
  return b;
}
export function paintNowFee(f, rule, root = document, health = null) {
  const list = root.querySelectorAll('[data-nowfee]');
  if (!list.length || !f || !Number.isFinite(f.buy) || !Number.isFinite(f.sell)) return;
  const fresh = markPage(health) === 'live';
  const words = `${whenText(health)}, a small trade ${fresh ? 'pays' : 'paid'}`;
  const key = `${f.buy}|${f.sell}|${rule?.feeMin}|${fresh}`;
  for (const box of list) {
    if (box.dataset.nowfee === 'verdict') {
      const b = boxes.get(box) || buildVerdict(box);
      b.lamp.el.hidden = !health;
      if (health) b.lamp.paint(health);
      if (b.key === key) continue;
      b.key = key;
      const s = verdict(f.sell, 'sell', rule?.feeMin), same = feePct(f.buy) === feePct(f.sell), pays = fresh ? 'pays' : 'paid';
      box.className = `nowfee nf-in nf-${s.tone}`;
      b.word.textContent = s.word;
      b.vs.textContent = `${s.vs}. a small buy ${pays} ${same ? 'the same' : feePct(f.buy)}.`;
      continue;
    }
    const b = boxes.get(box) || build(box);
    if (b.say.textContent !== words) b.say.textContent = words;
    b.lamp.el.hidden = !health;
    if (health) b.lamp.paint(health);
    if (b.key === key) continue;
    b.key = key;
    b.row.replaceChildren(...[['buy', f.buy], ['sell', f.sell]].map(([side, ppm]) => {
      const s = verdict(ppm, side, rule?.feeMin), c = el('div', `nf-side nf-${s.tone}`);
      c.dataset.nf = side; // not data-side: that names the swap card's buy and sell buttons
      const top = el('p', 'nf-top');
      top.append(el('span', 'nf-k', `${side}ing${fresh ? ' now' : ''}`), el('b', 'nf-v', `${feePct(ppm)} fee`));
      c.append(top, el('p', 'nf-w', s.word), el('p', 'nf-vs', s.vs));
      return c;
    }));
  }
}
