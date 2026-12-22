// a shared bag check's preview (replay-card.mjs draws it on the server, on raster.mjs's canvas): 1200 x 630, the coin, what its
// pool would pay for a bag the screen shows at 1 SOL, where the rest goes, and the bag beside two bigger ones: all three drawn one
// size, each full to what the screen says of it, so that what changes from one to the next is the water.
// The numbers and the words are /bag's (bag-words.mjs askOf), the bags its drawing (sack.mjs), and what every card has is
// coin-card.mjs's. With none of it: the page's own picture (tools/bag-og.mjs), with no coin and no number on it.
import { pen, masthead, coinLine, fit, C, X0, X1 } from './coin-card.mjs';
import { taken } from './bag-words.mjs';
import { drawSack, levels, wordsAt, INK, RUFF } from './sack.mjs';

export const SIZE = { width: 1200, height: 630 };
const FOOT = 584; // X lays the page's title over the bottom left (420 x 90): only the site's address is there
const LEFT = 566; // the words end here
const FROM = 588, MID = 262; // the bags stand from here to X1, their bodies about this line
const DEPTH = [0, 240, 210, 158]; // how deep one, two or three of them are
/** Where the bags of a card stand: [{ cx, y, h }]. */
export const standsOf = (n) => { const h = DEPTH[n], w = (X1 - FROM) / n; return Array.from({ length: n }, (_, i) => ({ cx: FROM + w * (i + 0.5), y: MID + (n === 3 ? 0 : 8) - h * (0.5 - RUFF / 2), h })); };

function ground(ctx) {
  const { width: W, height: H } = SIZE, sky = ctx.createLinearGradient(0, 0, 0, H), glow = ctx.createRadialGradient(782, 330, 0, 782, 330, 560), cool = ctx.createRadialGradient(150, -60, 0, 150, -60, 700);
  sky.addColorStop(0, '#0a1c2a'); sky.addColorStop(1, '#050d14'); ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  cool.addColorStop(0, 'rgba(38,92,130,.6)'); cool.addColorStop(1, 'rgba(38,92,130,0)'); ctx.fillStyle = cool; ctx.fillRect(0, 0, W, H);
  glow.addColorStop(0, 'rgba(52,112,154,.5)'); glow.addColorStop(1, 'rgba(52,112,154,0)'); ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
}

/** s, more: bag-words.mjs askOf(). date: when the pool last traded, in words. mint: the coin's address, on every card. */
export function drawBagCard(ctx, { s, more, date, mint } = {}) {
  ground(ctx);
  const { font, text } = pen(ctx), fits = (t, size, w, weight, tight) => { let z = size; while (z > 20 && (font(z, weight, -z * tight), ctx.measureText(t).width > w)) z -= 2; return z; };
  masthead(ctx, text, 'bag check');
  if (!s) {
    ['what is your bag', 'really worth?'].forEach((t, i) => text(t, X0 - 3, 246 + i * 74, 72, i ? C.calm : C.text, 660, { spacing: -3.4, max: LEFT + 30 - X0 }));
    ['your screen says one number.', 'the pool would pay another.'].forEach((t, i) => text(t, X0, 396 + i * 40, 29, C.mute, 450, { spacing: -0.4 }));
    drawSack(ctx, { cx: 880, y: 160, h: 370 }, [0.66, 0.28, 0.06], { clock: 0.6 });
    text('calmpool.fun/bag', X0, FOOT, 24, C.text, 620);
    text('any pump.fun coin on pumpswap · no wallet, read only', X1, FOOT, 20, '#b9c4cc', 450, { align: 'right' });
    return;
  }
  coinLine(ctx, { font, text }, s, mint, 138, LEFT);

  // the answer, the bag it is for, and where the rest goes
  const big = fits(s.paid, 116, LEFT - X0, 660, 0.055);
  text(s.paid, X0 - 4, 256, big, C.calm, 660, { spacing: -big * 0.055 });
  [s.says, `for a bag the screen shows at ${s.screen}.`].forEach((t, i) => text(t, X0, 312 + i * 39, 30, C.text, 600, { spacing: -0.9, max: LEFT - X0 }));
  s.rows.slice(0, 2).forEach(([, amount, what], i) => {
    const y = 418 + i * 40, colour = i ? INK.fee : INK.price, t = taken(amount);
    text(t, X0, y, 27, colour, 640, { spacing: -0.7 }); font(27, 640, -0.7);
    text(i || s.limit === 'refused' ? what : 'the falling price', X0 + Math.max(190, ctx.measureText(t).width + 18), y, 25, C.mute, 450, { max: LEFT + 6 - X0 - Math.max(190, ctx.measureText(t).width + 18) });
  });

  // the bags, each full to what the screen says of it
  const all = [s, ...more], stands = standsOf(all.length), room = (X1 - FROM) / all.length - 14;
  const mid = (t, cx, y, size, colour, weight, shade) => { const gap = -size * 0.03, wide = (v) => ctx.measureText(v).width; font(size, weight, gap); const v = fit(t, room, wide), x = cx - wide(v) / 2; if (shade) text(v, x + 1, y + 2, size, 'rgba(4,18,30,.5)', weight, { spacing: gap }); text(v, x, y, size, colour, weight, { spacing: gap }); };
  all.forEach((m, i) => {
    const at = stands[i], { cx, y, h } = at, z = fits(m.full, Math.round(h * 0.215), h * 0.8, 660, 0.03), low = Math.round(h * 0.108);
    drawSack(ctx, at, m.shares, { clock: 0.6 + i * 1.7 });
    const top = wordsAt(at, levels(m.shares)[1], low + z * 0.95, 9);
    mid(m.you, cx, top + low * 0.8, low, '#dceefb', 600, true); mid(m.full, cx, top + low + z * 0.86, z, '#ffffff', 660, true);
    mid(`${m.screen} bag`, cx, y + h + 44, 24, C.text, 620);
    mid(m.limit ? 'would bring at most' : 'would bring', cx, y + h + 72, 20, C.mute, 450);
    mid(m.paid, cx, y + h + 105, fits(m.paid, 27, room, 640, 0.03), INK.paid, 640);
  });

  text('calmpool.fun/bag', X0, FOOT, 24, C.text, 620);
  text(`a full bag is what the screen says · ${date}`, X1, FOOT, 20, '#b9c4cc', 450, { align: 'right', max: 690 });
}
