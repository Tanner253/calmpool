// The quantum check's "save image": a 1200 x 675 png drawn in the browser, and the page's social card
// (web/assets/quantum-og.png, same drawing). Same numbers, same bar, same scale as the page.
import { LIMITS, PQ_SIGNER, TYPED_SIGNER, limitToday, measure, modelParts, num, total, verdict } from './quantum-core.mjs';

export const CARD = { width: 1200, height: 675 };
const FONT = 'Inter, "Inter fallback", system-ui, sans-serif';
const C = { text: '#eef0ee', mute: '#a5afb6', header: '#5b7488', accounts: '#5f93bd', instructions: '#8f9be0', key: '#cfc6ae', sig: '#f3f0e8', over: '#e5484d', overText: '#ff7b7f', calm: '#a9cbe6' };

export function drawCard(ctx, { name, row, today, pq, limit, title }) {
  const { width: W, height: H } = CARD, L = 72, R = W - 72, span = R - L;
  const { bytes, room } = measure(row, pq, limit), info = LIMITS.find((l) => l.bytes === limit);
  const domain = 1.045 * Math.max(LIMITS.at(-1).bytes, row.message + PQ_SIGNER * row.signers);
  const X = (v) => L + span * v / domain;
  const text = (s, x, y, size, color, weight = 500, align = 'left', spacing = 0) => {
    ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.letterSpacing = `${spacing}px`; ctx.fillText(s, x, y);
  };
  const bg = ctx.createRadialGradient(W / 2, -80, 0, W / 2, -80, 900);
  bg.addColorStop(0, '#12304a'); bg.addColorStop(.55, '#081723'); bg.addColorStop(1, '#050d14');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // the mark: a flat waterline
  ctx.fillStyle = '#f3f0e8'; ctx.beginPath(); ctx.arc(L + 21, 74, 21, 0, 7); ctx.fill();
  ctx.strokeStyle = '#050d14'; ctx.lineWidth = 2.8; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(L + 4.5, 79.5); ctx.lineTo(L + 37.5, 79.5); ctx.stroke();
  text('calm', L + 56, 84, 31, C.text, 650, 'left', -1.1);
  text('quantum check', R, 83, 24, C.mute, 500, 'right');

  const over = room < 0;
  if (title) {
    title.forEach((s, i) => text(s, L, 192 + i * 74, 68, C.text, 640, 'left', -3.2));
  } else {
    text(name, L, 166, 27, C.mute, 500);
    text(verdict(room), L, 250, 76, over ? C.overText : C.text, 640, 'left', -3.6);
  }
  const lane = (y, h, parts, sigs, cap) => {
    ctx.save(); ctx.beginPath(); ctx.roundRect(L, y, span, h, 12); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,.055)'; ctx.fillRect(L, y, span, h);
    let x = 0;
    const box = (w, color, gap = 1.5) => { ctx.fillStyle = color; ctx.fillRect(X(x), y, Math.max(1, X(x + w) - X(x) - (X(x + w) - X(x) > 6 ? gap : 0)), h); x += w; };
    for (const k of ['header', 'accounts', 'instructions']) box(parts[k], C[k]);
    for (const s of sigs) { if (s === PQ_SIGNER) { box(1314, C.key, 0); box(2420, C.sig, 3); } else box(s, C.sig); }
    if (x > cap) {
      ctx.beginPath(); ctx.rect(X(cap), y, X(x) - X(cap), h); ctx.clip();
      ctx.fillStyle = 'rgba(190,38,44,.82)'; ctx.fillRect(X(cap), y, X(x) - X(cap), h);
      ctx.strokeStyle = 'rgba(255,190,190,.4)'; ctx.lineWidth = 3;
      for (let i = X(cap) - h; i < X(x) + h; i += 15) { ctx.beginPath(); ctx.moveTo(i, y + h); ctx.lineTo(i + h, y); ctx.stroke(); }
    }
    ctx.restore();
  };
  const mark = (cap, y, h, color) => { ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(X(cap), y); ctx.lineTo(X(cap), y + h); ctx.stroke(); };
  const y0 = title ? 356 : 340, was = limitToday(row.format);
  text('today', L, y0 - 12, 22, C.mute); text(`${num(row.wire)} bytes`, L + 74, y0 - 12, 22, C.text, 600);
  lane(y0, 30, today, Array(row.signers).fill(today.signatures / row.signers), was);
  mark(was, y0 - 6, 42, C.mute);
  const y1 = y0 + 84;
  text('with ML-DSA-44', L, y1 - 13, 22, C.mute); text(`${num(bytes)} bytes`, L + 184, y1 - 13, 22, C.text, 600);
  lane(y1, 92, modelParts(row, pq), [...Array(pq).fill(PQ_SIGNER), ...Array(row.signers - pq).fill(TYPED_SIGNER)], limit);
  mark(limit, y1 - 10, 116, over ? C.over : C.calm);
  const right = X(limit) > W * .72;
  text(`${num(limit)} limit, ${info.state}${info.state === 'proposed' ? ` (${info.source})` : ''}`, X(limit) + (right ? 2 : -2), y1 + 136, 21, over ? C.overText : C.calm, 550, right ? 'right' : 'left');
  text('calmpool.fun/quantum', L, H - 42, 24, C.text, 600);
  text(title ? `a real calm swap: ${num(row.wire)} bytes today, ${num(total(modelParts(row, pq)))} modelled` : 'a size model, not a security check', R, H - 42, 21, C.mute, 450, 'right');
}

export async function cardBlob(state) {
  await Promise.all(['450 21px Inter', '640 76px Inter'].map((f) => document.fonts.load(f)));
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width; canvas.height = CARD.height;
  drawCard(canvas.getContext('2d'), state);
  return new Promise((yes, no) => canvas.toBlob((b) => (b ? yes(b) : no(new Error('no image'))), 'image/png'));
}
