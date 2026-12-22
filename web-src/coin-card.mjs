// fee replay's "save image": a 1200 x 675 png drawn in the browser, a shared link's preview (replay-card.mjs draws
// it on the server, on raster.mjs's canvas), and the page's social card (web/assets/replay-og.png, the same drawing
// over calm's own trades). Same numbers and same river as the page.
// A coin's name comes from the chain: it is drawn as text, isolated from the words around it, and cut to fit.

export const CARD = { width: 1200, height: 675 };
/** The left and right edges of what is written on a card. */
export const X0 = 64, X1 = CARD.width - 64;
const FONT = 'Inter, "Inter fallback", system-ui, sans-serif';
export const C = { text: '#eef0ee', mute: '#a5afb6', calm: '#a9cbe6', hot: '#ff8a8d', sand: '#f3e2be' };
const LO = 450, TOP = 135_000; // the river's fee axis
const FOOT = 612; // the last line of words: a site that trims the card to 2:1 keeps rows 38 to 637

/** s cut to at most w px, with an ellipsis. measure: the px a string takes. */
export function fit(s, w, measure) {
  if (measure(s) <= w) return s;
  const c = [...s];
  let a = 0, b = c.length;
  while (a < b) { const m = (a + b + 1) >> 1; if (measure(`${c.slice(0, m).join('').trimEnd()}…`) <= w) a = m; else b = m - 1; }
  return a ? `${c.slice(0, a).join('').trimEnd()}…` : '';
}

/** The day of the last trade (seconds), in words. */
export const cardDate = (sec) => `${new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).toLowerCase()} utc`;

/* ── what every card has: also a shared sandwich check's (sandwich-card.mjs) ── */
/** Writing on a card: font() sets it, text() draws a string, cut to max px, and gives its width. */
export function pen(ctx) {
  const font = (size, weight, spacing = 0) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.letterSpacing = `${spacing}px`; };
  const text = (s, x, y, size, color, weight = 500, { align = 'left', spacing = 0, max = 0 } = {}) => {
    font(size, weight, spacing); ctx.fillStyle = color; ctx.textAlign = align;
    const t = max ? fit(s, max, (v) => ctx.measureText(v).width) : s, w = ctx.measureText(t).width;
    if (t) ctx.fillText(t, x, y);
    return w;
  };
  ctx.textBaseline = 'alphabetic'; ctx.direction = 'ltr';
  return { font, text };
}
/** The mark, and the name of the page the card leads to. */
export function masthead(ctx, text, page) {
  ctx.fillStyle = '#f3f0e8'; ctx.beginPath(); ctx.arc(X0 + 20, 62, 20, 0, 7); ctx.fill();
  ctx.strokeStyle = '#050d14'; ctx.lineWidth = 2.7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(X0 + 4.3, 67.2); ctx.lineTo(X0 + 35.7, 67.2); ctx.stroke();
  text('calm', X0 + 53, 72, 30, C.text, 650, { spacing: -1 });
  text(page, X1, 71, 24, C.mute, 500, { align: 'right' });
}
/** Which coin it is: its label, its name, and its address on every card, up to x = right. */
export function coinLine(ctx, { font, text }, { label, name }, mint, y, right) {
  const id = mint && `${mint.slice(0, 4)}…${mint.slice(-4)}`, tail = id && id !== label ? (font(22, 450), ctx.measureText(id).width + 16) : 0;
  let x = X0 + text(label, X0, y, 36, C.text, 640, { spacing: -1, max: name ? 330 : right - X0 - tail }) + 16;
  if (name) x += text(name, x, y, 26, C.mute, 450, { max: right - tail - x }) + 16;
  if (tail) text(id, x, y, 22, '#8b979f', 450);
}

/** say: coin-words.mjs sayReplay(); left out, a picture with no coin's numbers on it. L: shadow-river.mjs layout(). date: when the last trade landed, in words.
 *  title: two lines in place of the coin, for the page's own card. mint: the coin's address, so a look-alike's card
 *  cannot pass for the real one's. */
export function drawCard(ctx, { say = null, L, date, title, mint = '' }) {
  const { width: W, height: H } = CARD, { font, text } = pen(ctx);
  const bg = ctx.createRadialGradient(W * 0.36, -120, 0, W * 0.36, -120, 980);
  bg.addColorStop(0, say?.hot ? '#3a1a26' : '#14354f'); bg.addColorStop(0.5, '#081723'); bg.addColorStop(1, '#050d14');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  // the river: the whole tape in one width, the fee on a log scale, the water down to the edge. A fee that stayed
  // below pumpswap's all along gets a closer scale, so the space between the two lines is the picture
  const near = Boolean(say?.low && say.times && !say.rates), HI = near ? say.pumpPpm * 1.6 : TOP, soft = near || !say;
  const yT = 392, yB = 566, y = (p) => yT + (yB - yT) * (1 - Math.log(Math.max(LO, Math.min(HI, p)) / LO) / Math.log(HI / LO));
  const at = (x) => { const a = Math.floor((x / W) * L.width), b = Math.min(L.col.length - 1, Math.max(a, Math.floor(((x + 1) / W) * L.width))); let m = 0; for (let k = a; k <= b; k++) if (L.col[k] > m) m = L.col[k]; return y(m || L.col[Math.min(a, L.col.length - 1)] || LO); };
  const line = () => { ctx.beginPath(); for (let x = 0; x <= W; x++) if (x) ctx.lineTo(x, at(x)); else ctx.moveTo(0, at(0)); };
  const fill = ctx.createLinearGradient(0, yT, 0, H), edge = ctx.createLinearGradient(0, yT, 0, yB);
  for (const [s, c] of soft ? [[0, 'rgba(120,172,214,.6)'], [1, 'rgba(36,84,120,.6)']] : [[0, 'rgba(229,72,77,.72)'], [0.38, 'rgba(150,110,150,.46)'], [0.62, 'rgba(90,140,185,.36)'], [1, 'rgba(20,48,70,.5)']]) fill.addColorStop(s, c);
  for (const [s, c] of soft ? [[0, '#a9cbe6'], [1, '#a9cbe6']] : [[0, '#f0585c'], [0.42, '#c08fa6'], [0.6, '#8dbbe0'], [1, '#78acd6']]) edge.addColorStop(s, c);
  line(); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  line(); ctx.lineJoin = 'round'; ctx.lineWidth = 2.4; ctx.strokeStyle = edge; ctx.stroke();
  const shade = ctx.createLinearGradient(0, FOOT - 66, 0, H);
  shade.addColorStop(0, 'rgba(5,13,20,0)'); shade.addColorStop(0.38, 'rgba(5,13,20,.82)'); shade.addColorStop(1, 'rgba(5,13,20,.94)');
  ctx.fillStyle = shade; ctx.fillRect(0, FOOT - 66, W, H - FOOT + 66);
  // pumpswap's fee across it, named on its own plate
  if (say && !say.rates) {
    const py = y(say.pumpPpm);
    ctx.fillStyle = 'rgba(5,13,20,.5)'; ctx.fillRect(0, py - 2.5, W, 5);
    ctx.fillStyle = C.sand; ctx.fillRect(0, py - 1, W, 2);
    font(19, 600); const nm = `pumpswap ${say.pump}`, nw = ctx.measureText(nm).width + 26;
    ctx.beginPath(); ctx.roundRect(X1 - nw, py - 17, nw, 34, 10); ctx.fillStyle = '#122a3b'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(243,226,190,.6)'; ctx.stroke();
    text(nm, X1 - nw + 13, py + 6.5, 19, C.sand, 600);
  }

  if (near) {
    // the ratio, on a rule between the two lines, where there is room for it: the lines far enough apart, and no water
    // as high as the words
    const over = 'pumpswap\u2019s median over calm\u2019s', a = y(say.pumpPpm) + 12, b = y(say.calmPpm) - 12, mid = (a + b) / 2;
    font(58, 660, -2.5); let end = X0 + 50 + ctx.measureText(say.times).width; font(23, 500); end += ctx.measureText(over).width;
    let clear = b - a >= 50;
    for (let x = X0; clear && x <= end + 10; x++) clear = at(x) > mid + 32;
    if (clear) {
      ctx.fillStyle = 'rgba(238,240,238,.45)'; ctx.fillRect(X0 + 5, a, 2, b - a); ctx.fillRect(X0, a, 12, 2); ctx.fillRect(X0, b - 2, 12, 2);
      const w = text(say.times, X0 + 32, mid + 20, 58, C.text, 660, { spacing: -2.5 });
      text(over, X0 + 32 + w + 18, mid + 18, 23, C.mute, 500);
    }
  }

  masthead(ctx, text, 'fee replay');

  const col = 750; // the right column starts here
  if (title) {
    title.forEach((s, i) => text(s, X0, 178 + i * 76, 68, C.text, 640, { spacing: -3 }));
    text('any pump.fun coin that trades on pumpswap.', X0, 326, 27, C.mute, 450, { max: col - X0 - 30 });
  } else {
    coinLine(ctx, { font, text }, say, mint, 134, col - 40);
    const long = say.big.length > 6, room = col - X0 - 40;
    font(30, 500); const of = ctx.measureText(say.of).width;
    let size = long ? 82 : 116; // the largest that leaves the words after it whole
    while (size > 48 && (font(size, 660, -size * 0.05), ctx.measureText(say.big).width + of > room)) size -= 2;
    const big = text(say.big, X0 - 4, long ? 244 : 254, size, C.text, 660, { spacing: -size * 0.05 });
    text(say.of, X0 + big + 18, long ? 244 : 254, 30, C.mute, 500, { max: room - big + 4 });
    text(`${say.verdict}.`, X0, 314, 38, say.hot ? C.hot : C.calm, 600, { spacing: -1.2 });
    // up here and not in the footer: X lays the page's title over the bottom left of a preview
    text(`${say.ranged ? 'a range, by the clock.' : 'under calm\u2019s fee rule.'} a what-if, not income.`, X0, 350, 24, C.mute, 450, { max: col - X0 - 30 });
  }
  if (say) {
    // the two medians, on one scale from zero
    const most = Math.max(say.calmPpm, say.pumpPpm), row = (k, v, ppm, yy, color, low = ppm) => { // low: where a range starts; the rest of its bar is fainter
      const room = X1 - col - 20 - text(k, col, yy, 23, C.mute, 500);
      let size = 42; // the largest that clears the label
      while (size > 20 && (font(size, 640, -1.4), ctx.measureText(v).width > room)) size -= 1;
      text(v, X1, yy + 2, size, C.text, 640, { align: 'right', spacing: -1.4 });
      ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.roundRect(col, yy + 19, X1 - col, 12, 4); ctx.fill();
      ctx.fillStyle = color;
      for (const [v2, a] of low < ppm ? [[ppm, 0.4], [low, 1]] : [[ppm, 1]]) { ctx.globalAlpha = a; ctx.beginPath(); ctx.roundRect(col, yy + 19, Math.max(5, ((X1 - col) * v2) / most), 12, 4); ctx.fill(); }
      ctx.globalAlpha = 1;
    };
    row('calm\u2019s median', say.calm, say.calmPpm, 172, say.hot ? '#f0585c' : '#78acd6', say.calmLow);
    row(say.paid ? 'pumpswap\u2019s median' : 'pumpswap charged', say.pump, say.pumpPpm, 262, C.sand);
    text(`highest the rule reached: ${say.top}`, col, 334, 23, C.mute, 500, { max: X1 - col });
  }

  text('calmpool.fun/replay', X0, FOOT, 24, C.text, 620);
  text(say ? `${title ? `a what-if, not income · ${say.label}: ` : ''}${say.window} · ${date} · rule ${say.rule}` : 'a what-if, not income', X1, FOOT, 20, '#b9c4cc', 450, { align: 'right', max: 800 });
}

export async function cardBlob(state) {
  await Promise.all(['450 20px Inter', '660 116px Inter'].map((f) => document.fonts.load(f)));
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width; canvas.height = CARD.height;
  drawCard(canvas.getContext('2d'), state);
  return new Promise((yes, no) => canvas.toBlob((b) => (b ? yes(b) : no(new Error('no image'))), 'image/png'));
}
