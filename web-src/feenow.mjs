// the "right now" strip: what a small buy and a small sell pay at this moment, each with a plain
// verdict and a comparison with a normal flat-fee pool. One reading feeds it: src.feesNow(), the
// same one the fee gauge, the dock and the market header use. Nothing is shown until that reading
// exists, and the demo never shows it.
import { el } from './ui.mjs';

// a normal flat-fee dex pool charges 0.25% on every trade (raydium's standard pools)
export const FLAT_PPM = 2500;
export const PANIC_PPM = 10_000;
const fmtPct = (ppm) => { const v = ppm / 1e4; return `${v.toFixed(v >= 10 ? 0 : v >= 1 ? 1 : 2)}%`; };
const fmtX = (x) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1));

// the words for one side: its tone (calm, even, warm, hot), a verdict and the comparison
export function verdict(ppm, side, feeMin = 0) {
  const r = ppm / FLAT_PPM;
  const vs = r < 0.95 ? `~${fmtX(1 / r)}x cheaper than a 0.25% pool` : r > 1.05 ? `~${fmtX(r)}x a 0.25% pool's fee` : 'about the same as a 0.25% pool';
  if (ppm >= PANIC_PPM) return { tone: 'hot', word: side === 'sell' ? 'panic pricing' : 'chase pricing', vs };
  if (feeMin && ppm <= feeMin * 1.15) return { tone: 'calm', word: 'cheapest it gets', vs };
  if (r < 0.95) return { tone: 'calm', word: 'cheaper than a normal dex', vs };
  if (r <= 1.05) return { tone: 'even', word: 'about a normal dex', vs };
  return { tone: 'warm', word: 'pricier than a normal dex', vs };
}

let last = '';
export function paintNowFee(f, rule, root = document) {
  const boxes = root.querySelectorAll('[data-nowfee]');
  if (!boxes.length || !f || !Number.isFinite(f.buy) || !Number.isFinite(f.sell)) return;
  const key = `${f.buy}|${f.sell}|${rule?.feeMin}`;
  if (key === last) return;
  last = key;
  const sides = [['buy', 'buying now', f.buy], ['sell', 'selling now', f.sell]].map(([side, k, ppm]) => ({ side, k, ppm, ...verdict(ppm, side, rule?.feeMin) }));
  for (const box of boxes) {
    const head = el('p', 'nf-h');
    head.append(el('i', 'nf-dot'), 'right now, a small trade pays');
    const row = el('div', 'nf-row');
    for (const s of sides) {
      const c = el('div', `nf-side nf-${s.tone}`);
      c.dataset.side = s.side;
      const top = el('p', 'nf-top');
      top.append(el('span', 'nf-k', s.k), el('b', 'nf-v', `${fmtPct(s.ppm)} fee`));
      c.append(top, el('p', 'nf-w', s.word), el('p', 'nf-vs', s.vs));
      row.append(c);
    }
    box.replaceChildren(head, row);
    box.hidden = false;
  }
}
