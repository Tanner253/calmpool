// a small stand-in for the browser's 2D canvas, so the server can draw the fee replay's card (coin-card.mjs
// drawCard) with no packages: the calls that drawing makes and no others, and a PNG writer on node:zlib.
//
// Only what is written here exists. An unknown call or property throws, so a change to drawCard that this file cannot
// draw fails its tests (tests/raster.mjs, tests/replay-card.mjs) and never comes out as a card with something missing.
//
// Shapes are filled by the nonzero rule, on 16 lines a pixel with exact cover along each line. Colour is kept as
// numbers and rounded once, at the end. Letters are the site's own Inter as outlines (card-font.mjs), kerned; the
// font's optional touches (an arrow from "->") are left out. A character the font lacks is refused: ask drawable().
import { deflateSync, inflateRawSync } from 'node:zlib';
import FONT from './card-font.mjs';

/* ── the letters ── */
let font = null;
function letters() {
  if (font) return font;
  const f = JSON.parse(inflateRawSync(Buffer.from(FONT, 'base64')).toString('utf8'));
  const [light, heavy] = f.weights;
  return (font = { ...f, light, heavy, at: new Map([...f.chars].map((c, i) => [c, i])), cut: new Map() });
}
const plain = (s) => String(s).normalize('NFC');
/** Whether every character of s is in the font. */
export const drawable = (s) => { const { at } = letters(); return [...plain(s)].every((c) => at.has(c)); };
/** The glyphs of a string, or an error that names what is missing. */
function shape(s) {
  const { at } = letters();
  return [...plain(s)].map((c) => { if (!at.has(c)) throw new RangeError(`no letter for U+${c.codePointAt(0).toString(16)}`); return at.get(c); });
}
/** A glyph's contours at a weight, in font units, y up: [[x, y, on the curve], ...] each starting on the curve. */
function outline(g, t) {
  const { cut, glyphs } = letters(), key = g * 1024 + Math.round(t * 1000);
  let out = cut.get(key);
  if (out) return out;
  const [, , ends, on, dx, dy, ux, uy] = glyphs[g];
  let i = 0;
  out = ends.map((n) => {
    const p = [];
    for (let k = 0, x = 0, y = 0; k < n; k++, i++) { x += dx[i]; y += dy[i]; p.push([x + ux[i] * t, y + uy[i] * t, on[i] === '1']); }
    // two points off the curve in a row have one on it half way between them
    const full = p.flatMap((a, k) => { const b = p[(k + 1) % n]; return a[2] || b[2] ? [a] : [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, true]]; });
    const s = full.findIndex((a) => a[2]);
    return [...full.slice(s), ...full.slice(0, s)];
  });
  if (cut.size > 1500) cut.clear();
  cut.set(key, out);
  return out;
}

/* ── colour ── */
const COLOURS = new Map();
/** '#rrggbb', 'rgb(r,g,b)' or 'rgba(r,g,b,a)' as [r, g, b, a]. */
export function colour(s) {
  let c = COLOURS.get(s);
  if (c) return c;
  const h = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s), n = h ? null : /^rgba?\((\d{1,3}),(\d{1,3}),(\d{1,3})(?:,(\d*\.?\d+))?\)$/.exec(String(s).replace(/\s/g, ''));
  if (!h && !n) throw new TypeError(`not a colour drawn here: ${String(s).slice(0, 40)}`);
  c = h ? [...h.slice(1).map((v) => parseInt(v, 16)), 1] : [...n.slice(1, 4).map((v) => Math.min(255, Number(v))), n[4] === undefined ? 1 : Math.min(1, Number(n[4]))];
  if (COLOURS.size > 200) COLOURS.clear();
  COLOURS.set(s, c);
  return c;
}
const RAMP = 2048;
class Gradient {
  constructor(at) { this.at = at; this.stops = []; this.table = null; Object.preventExtensions(this); }
  addColorStop(o, c) { if (!(o >= 0 && o <= 1)) throw new RangeError('a colour stop is between 0 and 1'); this.stops.push([o, colour(c)]); this.stops.sort((a, b) => a[0] - b[0]); this.table = null; }
  /** Its colours in RAMP + 1 even steps. */
  ramp() {
    if (this.table) return this.table;
    const t = new Float32Array((RAMP + 1) * 4), s = this.stops;
    for (let i = 0; i <= RAMP && s.length; i++) {
      const o = i / RAMP;
      let k = 0;
      while (k < s.length - 1 && s[k + 1][0] <= o) k++;
      const [o0, a] = s[k], [o1, b] = s[Math.min(k + 1, s.length - 1)], u = o1 > o0 ? Math.max(0, Math.min(1, (o - o0) / (o1 - o0))) : 0;
      for (let j = 0; j < 4; j++) t[i * 4 + j] = a[j] + (b[j] - a[j]) * u;
    }
    return (this.table = t);
  }
}

/* ── the canvas ── */
const SUB = 16; // lines a pixel
const FLAT = 0.01; // px a straight piece may be off its curve
const BODY = 0.6; // a browser draws light letters on dark fuller than their outline: this much of c (1 - c) more at cover c
const near = (a, b) => Math.abs(a - b) < 1e-9;

export class Raster {
  constructor(width, height) {
    this.width = width; this.height = height;
    this.px = new Float32Array(width * height * 3); // opaque black to start with: what the card is drawn on covers it all
    this.fillStyle = '#000000'; this.strokeStyle = '#000000'; this.globalAlpha = 1;
    this.lineWidth = 1; this.lineCap = 'butt'; this.lineJoin = 'miter';
    this.font = '500 10px Inter'; this.letterSpacing = '0px'; this.textAlign = 'left'; this.textBaseline = 'alphabetic'; this.direction = 'ltr';
    this.path = []; // contours: { p: [x, y, x, y, ...], closed }
    this.cover = new Float32Array(width + 2); this.run = new Float32Array(width + 2);
    Object.preventExtensions(this);
  }

  createLinearGradient(x0, y0, x1, y1) { return new Gradient({ x0, y0, dx: x1 - x0, dy: y1 - y0 }); }
  createRadialGradient(x0, y0, r0, x1, y1, r1) { if (x0 !== x1 || y0 !== y1 || r0 !== 0 || !(r1 > 0)) throw new RangeError('only a plain round gradient is drawn here'); return new Gradient({ x0, y0, r: r1 }); }

  /* the path */
  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push({ p: [x, y], closed: false }); }
  lineTo(x, y) { const c = this.path.at(-1); if (!c) this.moveTo(x, y); else { if (c.closed) this.path.push({ p: [c.p[0], c.p[1], x, y], closed: false }); else c.p.push(x, y); } }
  closePath() { const c = this.path.at(-1); if (c) c.closed = true; }
  arc(x, y, r, a0, a1) {
    const turn = Math.min(Math.PI * 2, a1 - a0);
    if (!(turn > 0) || !(r > 0)) throw new RangeError('only an arc that runs clockwise is drawn here');
    const n = steps(r, turn);
    for (let i = 0; i <= n; i++) this.lineTo(x + r * Math.cos(a0 + (turn * i) / n), y + r * Math.sin(a0 + (turn * i) / n));
  }
  roundRect(x, y, w, h, r) {
    if (!(w > 0 && h > 0 && r >= 0)) throw new RangeError('only a rounded box with a size is drawn here');
    const k = Math.min(r, w / 2, h / 2), n = steps(k, Math.PI / 2), p = [];
    for (const [cx, cy, a] of [[x + w - k, y + k, -Math.PI / 2], [x + w - k, y + h - k, 0], [x + k, y + h - k, Math.PI / 2], [x + k, y + k, Math.PI]]) for (let i = 0; i <= n; i++) p.push(cx + k * Math.cos(a + (Math.PI * i) / (2 * n)), cy + k * Math.sin(a + (Math.PI * i) / (2 * n)));
    this.path.push({ p, closed: true });
  }

  /* what puts colour down */
  fill() { this.#paint(this.path.map((c) => c.p), this.fillStyle); }
  stroke() {
    const r = this.lineWidth / 2, out = [];
    // a box for each piece and a round where two meet: all wound the same way, so together they are one shape
    const n = steps(r, Math.PI * 2), dot = (x, y) => { const p = []; for (let i = n; i > 0; i--) p.push(x + r * Math.cos((2 * Math.PI * i) / n), y + r * Math.sin((2 * Math.PI * i) / n)); out.push(p); };
    for (const { p, closed } of this.path) {
      const q = [];
      for (let i = 0; i < p.length; i += 2) if (!i || !near(p[i], q.at(-2)) || !near(p[i + 1], q.at(-1))) q.push(p[i], p[i + 1]);
      if (closed && !(near(q[0], q.at(-2)) && near(q[1], q.at(-1)))) q.push(q[0], q[1]);
      const m = q.length / 2;
      if (m > 2 && this.lineJoin !== 'round') throw new RangeError('only round corners are drawn here');
      if (!closed && !['butt', 'round'].includes(this.lineCap)) throw new RangeError(`line cap ${this.lineCap} is not drawn here`);
      for (let i = 0; i < m - 1; i++) {
        const [x0, y0, x1, y1] = [q[2 * i], q[2 * i + 1], q[2 * i + 2], q[2 * i + 3]], l = Math.hypot(x1 - x0, y1 - y0), nx = (-(y1 - y0) / l) * r, ny = ((x1 - x0) / l) * r;
        out.push([x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny]);
      }
      const from = closed || this.lineCap === 'round' ? 0 : 1, to = closed ? m - 1 : this.lineCap === 'round' ? m : m - 1;
      for (let i = from; i < to; i++) {
        const j = 2 * i, a = i ? 2 * (i - 1) : 2 * (m - 2), b = i < m - 1 ? j + 2 : 2; // a closed shape's start meets its end
        const ux = q[j] - q[a], uy = q[j + 1] - q[a + 1], vx = q[b] - q[j], vy = q[b + 1] - q[j + 1];
        if ((!closed && (!i || i === m - 1)) || Math.abs(ux * vy - uy * vx) > 0.05 * (ux * vx + uy * vy)) dot(q[j], q[j + 1]); // hardly a turn leaves no gap to fill
      }
    }
    this.#paint(out, this.strokeStyle);
  }
  fillRect(x, y, w, h) { this.#paint([[x, y, x + w, y, x + w, y + h, x, y + h]], this.fillStyle); }

  /* text */
  #type() {
    const m = /^(\d{3}) (\d+(?:\.\d+)?)px Inter\b/.exec(this.font), { light, heavy, em } = letters(), gap = /^(-?\d*\.?\d+(?:e-\d+)?)px$/.exec(this.letterSpacing);
    if (!m || !gap || m[1] < light || m[1] > heavy) throw new RangeError(`not a font drawn here: ${this.font} ${this.letterSpacing}`);
    return { t: (m[1] - light) / (heavy - light), scale: m[2] / em, gap: Number(gap[1]) };
  }
  /** Where each glyph starts, in px, and the whole width. As in a browser, spacing follows every letter, the last too. */
  #set(s) {
    const { t, scale, gap } = this.#type(), f = letters(), gs = shape(s), xs = [];
    let x = 0;
    gs.forEach((g, i) => {
      if (i) { const a = f.left[gs[i - 1]], b = f.right[g]; x += (f.kern[a][b] + f.kernUp[a][b] * t) * scale; }
      xs.push(x);
      x += (f.glyphs[g][0] + f.glyphs[g][1] * t) * scale + gap;
    });
    return { gs, xs, width: x, t, scale };
  }
  measureText(s) { return { width: this.#set(s).width }; }
  fillText(s, x, y) {
    if (this.textBaseline !== 'alphabetic' || this.direction !== 'ltr' || !['left', 'right'].includes(this.textAlign)) throw new RangeError('text is drawn left to right, on its baseline');
    const { gs, xs, width, t, scale } = this.#set(s), x0 = this.textAlign === 'right' ? x - width : x, out = [];
    gs.forEach((g, i) => { for (const c of outline(g, t)) out.push(curve(c, x0 + xs[i], y, scale)); });
    this.#paint(out, this.fillStyle, BODY);
  }

  /* ── the fill: contours of [x, y, ...], each closed ── */
  #paint(contours, style, body = 0) {
    const { width: W, height: H, cover, run } = this, L = H * SUB;
    let n = 0;
    for (const p of contours) n += p.length / 2;
    const X = new Float64Array(n), D = new Float64Array(n), A = new Int32Array(n), B = new Int32Array(n), S = new Int8Array(n);
    let m = 0;
    for (const p of contours) for (let i = 0, k = p.length; i < k; i += 2) {
      let x0 = p[i], y0 = p[i + 1] * SUB, x1 = p[(i + 2) % k], y1 = p[(i + 3) % k] * SUB, s = 1;
      if (!Number.isFinite(x0 + y0)) throw new RangeError('a point that is not a number');
      if (y0 > y1) { [x0, y0, x1, y1] = [x1, y1, x0, y0]; s = -1; }
      const a = Math.max(0, Math.ceil(y0 - 0.5)), b = Math.min(L, Math.ceil(y1 - 0.5)); // the lines, at their middles, it crosses
      if (a >= b) continue;
      const d = (x1 - x0) / (y1 - y0);
      X[m] = x0 + (a + 0.5 - y0) * d; D[m] = d; A[m] = a; B[m] = b; S[m++] = s;
    }
    if (!m) return;
    const order = Array.from({ length: m }, (_, i) => i).sort((i, j) => A[i] - A[j]), live = new Int32Array(m), ink = this.#ink(style, body);
    let on = 0, next = 0, line = A[order[0]];
    while (on || next < m) {
      if (!on && A[order[next]] > line) line = A[order[next]];
      const row = Math.floor(line / SUB), end = (row + 1) * SUB;
      let left = W, right = -1;
      for (; line < end; line++) {
        let k = 0;
        for (let i = 0; i < on; i++) { const e = live[i]; if (B[e] > line) live[k++] = e; }
        on = k;
        while (next < m && A[order[next]] <= line) live[on++] = order[next++];
        // left to right; nearly in order already, from the line above
        for (let i = 1; i < on; i++) { const e = live[i], x = X[e]; let j = i - 1; while (j >= 0 && X[live[j]] > x) { live[j + 1] = live[j]; j--; } live[j + 1] = e; }
        for (let i = 0, wind = 0, from = 0; i < on; i++) {
          const e = live[i];
          if (!wind) from = X[e];
          wind += S[e];
          if (!wind) {
            const a = from < 0 ? 0 : from > W ? W : from, to = X[e], b = to < 0 ? 0 : to > W ? W : to;
            if (b > a) {
              const ia = Math.floor(a), ib = Math.floor(b);
              if (ia === ib) cover[ia] += b - a;
              else { cover[ia] += ia + 1 - a; cover[ib] += b - ib; run[ia + 1] += 1; run[ib] -= 1; }
              if (ia < left) left = ia;
              if (ib > right) right = ib;
            }
          }
          X[e] += D[e];
        }
      }
      if (right >= left) ink(row, left, Math.min(right, W - 1));
      for (let i = left; i <= right + 1; i++) cover[i] = run[i] = 0;
    }
  }
  /** What lays a row's cover down in a style: (y, first, last). Letters (body) are always in one colour. */
  #ink(style, body) {
    const { px, width: W, cover, run, globalAlpha } = this, one = globalAlpha;
    const put = (i, r, g, b, a) => { px[i] += (r - px[i]) * a; px[i + 1] += (g - px[i + 1]) * a; px[i + 2] += (b - px[i + 2]) * a; };
    if (!(style instanceof Gradient)) {
      const [r, g, b, a] = colour(style), k = a * one;
      return (y, x0, x1) => { for (let x = x0, sum = 0, i = (y * W + x0) * 3; x <= x1; x++, i += 3) { sum += run[x]; const c = Math.min(1, (sum + cover[x]) / SUB); if (c > 0) put(i, r, g, b, (c + body * c * (1 - c)) * k); } };
    }
    const t = style.ramp(), { x0: gx, y0: gy, dx, dy, r } = style.at, len = r ? 0 : dx * dx + dy * dy;
    return (y, x0, x1) => {
      const v = y + 0.5 - gy;
      for (let x = x0, sum = 0, i = (y * W + x0) * 3; x <= x1; x++, i += 3) {
        sum += run[x];
        const c = Math.min(1, (sum + cover[x]) / SUB);
        if (!(c > 0)) continue;
        const u = x + 0.5 - gx, at = r ? Math.sqrt(u * u + v * v) / r : (u * dx + v * dy) / len, j = Math.round(Math.max(0, Math.min(1, at)) * RAMP) * 4;
        put(i, t[j], t[j + 1], t[j + 2], c * one * t[j + 3]);
      }
    };
  }

  /** The picture as bytes, r g b a pixel. */
  rgb() { const { px } = this, out = new Uint8Array(px.length); for (let i = 0; i < px.length; i++) out[i] = px[i] + 0.5; return out; } // a mix of colours never leaves 0 to 255
  png() { return png(this.width, this.height, this.rgb()); }
}
/** Straight pieces for a turn of a circle, close enough to it. */
const steps = (r, turn) => Math.max(2, Math.ceil(turn / (2 * Math.acos(1 - Math.min(0.5, FLAT / Math.max(r, FLAT))))));
/** A glyph's contour in px. */
function curve(c, x0, y0, k) {
  const p = [];
  for (let i = 0; i < c.length; i++) {
    const [ax, ay, on] = c[i];
    if (on) { p.push(x0 + ax * k, y0 - ay * k); continue; }
    const [sx, sy] = c[i - 1], [ex, ey] = c[(i + 1) % c.length], n = Math.ceil(Math.sqrt((Math.hypot(sx - 2 * ax + ex, sy - 2 * ay + ey) * k) / (4 * FLAT)));
    for (let j = 1; j < n; j++) { const u = j / n, v = 1 - u; p.push(x0 + (v * v * sx + 2 * u * v * ax + u * u * ex) * k, y0 - (v * v * sy + 2 * u * v * ay + u * u * ey) * k); }
  }
  return p;
}

/* ── png ── */
const CRC = Int32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c; });
const crc = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
/** A PNG of width x height, three bytes a pixel. Each row is stored as its difference from the pixel before or from
 *  the row above, whichever is smaller. */
export function png(width, height, rgb) {
  const w = width * 3, raw = Buffer.alloc((w + 1) * height);
  if (rgb.length !== w * height) throw new RangeError('that many bytes are not this picture');
  for (let y = 0, o = 0; y < height; y++) {
    const at = y * w;
    let s = 0, u = 0;
    for (let i = 0; i < w; i++) { const v = rgb[at + i], a = (v - (i < 3 ? 0 : rgb[at + i - 3])) << 24 >> 24, b = (v - (y ? rgb[at + i - w] : 0)) << 24 >> 24; s += a < 0 ? -a : a; u += b < 0 ? -b : b; }
    const up = y > 0 && u <= s;
    raw[o++] = up ? 2 : 1;
    for (let i = 0; i < w; i++) raw[o++] = rgb[at + i] - (up ? rgb[at + i - w] : i < 3 ? 0 : rgb[at + i - 3]);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2; // eight bits, rgb
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('sRGB', Buffer.from([0])), chunk('IDAT', deflateSync(raw, { level: 7 })), chunk('IEND', Buffer.alloc(0))]);
}
