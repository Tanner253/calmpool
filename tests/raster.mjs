// web-src/raster.mjs, the canvas the server draws the fee replay's card on: shapes against their known areas, the
// nonzero rule, colour and gradients, letters against what a browser measured, what it refuses, and the PNG it writes,
// read back by a decoder written here.
import { inflateSync } from 'node:zlib';
import { Raster, png, drawable, colour } from '../web-src/raster.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const close = (a, b, by) => Math.abs(a - b) <= by;
const throws = (f) => { try { f(); return false; } catch { return true; } };

/** White on black: the cover each pixel got, 0 to 1. */
const drawn = (w, h, f) => { const c = new Raster(w, h); c.fillStyle = c.strokeStyle = '#ffffff'; f(c); return { at: (x, y) => c.px[(y * w + x) * 3] / 255, sum: c.px.reduce((a, v) => a + v, 0) / 765, c }; };

// ---- shapes
{
  const r = drawn(20, 20, (c) => c.fillRect(3, 4, 5, 6));
  ok(r.sum === 30 && r.at(3, 4) === 1 && r.at(7, 9) === 1 && r.at(2, 4) === 0 && r.at(8, 4) === 0 && r.at(3, 10) === 0, 'a box on whole pixels fills those and no others');
  const h = drawn(20, 20, (c) => c.fillRect(3.25, 4.5, 5, 6));
  ok(close(h.at(3, 6), 0.75, 1e-6) && close(h.at(8, 6), 0.25, 1e-6) && close(h.at(5, 4), 0.5, 1e-6) && close(h.at(3, 4), 0.375, 1e-6) && close(h.sum, 30, 1e-3), 'a box between pixels covers each by its share');
  for (const R of [1.5, 7, 40]) { const d = drawn(100, 100, (c) => { c.beginPath(); c.arc(50.3, 49.6, R, 0, 7); c.fill(); }); ok(close(d.sum, Math.PI * R * R, 0.01 * Math.PI * R * R + 0.02), `a disc of ${R} px has its area (${d.sum.toFixed(2)} of ${(Math.PI * R * R).toFixed(2)})`); }
  const t = drawn(60, 60, (c) => { c.beginPath(); c.moveTo(5, 5); c.lineTo(50, 12); c.lineTo(20, 55); c.closePath(); c.fill(); });
  ok(close(t.sum, Math.abs(45 * 50 - 15 * 7) / 2, 1.5), 'a triangle has its area');
  const b = drawn(60, 40, (c) => { c.beginPath(); c.roundRect(10, 10, 40, 20, 6); c.fill(); });
  ok(close(b.sum, 800 - (4 - Math.PI) * 36, 0.3) && b.at(10, 10) < 0.1 && b.at(30, 10) === 1, `a rounded box is a box without its corners (${b.sum.toFixed(2)}, ${b.at(10,10).toFixed(2)})`);
  const s = drawn(60, 40, (c) => { c.beginPath(); c.roundRect(10, 10, 5, 12, 4); c.fill(); });
  ok(close(s.sum, 60 - (4 - Math.PI) * 6.25, 0.2), `a corner larger than its box is cut to it (${s.sum.toFixed(2)})`);
  const off = drawn(20, 20, (c) => { c.fillRect(-50, -50, 200, 55); c.fillRect(15, 10, 900, 1); c.fillRect(-9, 30, 5, 5); });
  ok(close(off.sum, 100 + 5, 1e-3), 'what falls outside the picture is left out');
}
// ---- one shape, not two
{
  const two = drawn(20, 20, (c) => { c.beginPath(); for (const x of [2, 6]) { c.moveTo(x, 2); c.lineTo(x + 8, 2); c.lineTo(x + 8, 10); c.lineTo(x, 10); c.closePath(); } c.fillStyle = 'rgba(255,255,255,.5)'; c.fill(); });
  ok(close(two.at(8, 5), 0.5, 1e-6) && close(two.at(3, 5), 0.5, 1e-6), 'where two parts of a shape overlap the colour goes down once');
  const hole = drawn(20, 20, (c) => { c.beginPath(); c.moveTo(2, 2); c.lineTo(18, 2); c.lineTo(18, 18); c.lineTo(2, 18); c.closePath(); c.moveTo(6, 6); c.lineTo(6, 14); c.lineTo(14, 14); c.lineTo(14, 6); c.closePath(); c.fill(); });
  ok(hole.at(10, 10) === 0 && close(hole.sum, 256 - 64, 1e-3), 'a part wound the other way is a hole');
}
// ---- lines
{
  const l = (cap) => drawn(60, 20, (c) => { c.lineWidth = 6; c.lineCap = cap; c.beginPath(); c.moveTo(10, 10); c.lineTo(50, 10); c.stroke(); }).sum;
  ok(close(l('butt'), 240, 1e-3) && close(l('round'), 240 + Math.PI * 9, 0.4), 'a line is its length by its width, and a round end adds half a disc');
  const z = drawn(60, 60, (c) => { c.lineWidth = 4; c.lineJoin = 'round'; c.strokeStyle = 'rgba(255,255,255,.5)'; c.beginPath(); for (let i = 0; i <= 50; i++) c[i ? 'lineTo' : 'moveTo'](5 + i, 30 + (i % 2 ? 12 : -12)); c.stroke(); });
  ok(z.c.px.every((v) => v <= 127.51), 'a line that crosses itself is still one shape');
  const flat = (step) => drawn(60, 60, (c) => { c.lineWidth = 2.4; c.lineJoin = 'round'; c.beginPath(); for (let i = 0; i <= 40; i += step) c[i ? 'lineTo' : 'moveTo'](10 + i, 10 + i); c.stroke(); }).sum;
  ok(close(flat(1), flat(40), 1e-3) && close(flat(40), 40 * Math.SQRT2 * 2.4, 0.2), 'a line in forty pieces weighs what it does in one');
  const box = drawn(60, 60, (c) => { c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath(); c.roundRect(10, 10, 40, 40, 8); c.stroke(); });
  ok(close(box.sum, 2 * (160 - 64 + 2 * Math.PI * 8), 0.6), 'round a closed shape, all the way');
}
// ---- colour
{
  ok(colour('#ff8a8d').join() === '255,138,141,1' && colour('rgba(5,13,20,.82)').join() === '5,13,20,0.82' && colour('rgb(1,2,3)').join() === '1,2,3,1', 'colours are read as css has them');
  ok(['red', '#fff', 'hsl(1,2%,3%)', 'rgba(1,2)', '', undefined].every((x) => throws(() => colour(x))), 'and one it does not know is refused, not guessed');
  const c = new Raster(4, 101), g = c.createLinearGradient(0, 0, 0, 100);
  g.addColorStop(1, '#0000ff'); g.addColorStop(0, '#ff0000'); g.addColorStop(0.5, '#00ff00');
  c.fillStyle = g; c.fillRect(0, 0, 4, 101);
  const at = (y) => [...c.px.slice(y * 12, y * 12 + 3)];
  ok(close(at(0)[0], 255, 3) && close(at(25)[0], 125, 3) && close(at(25)[1], 130, 3) && close(at(50)[1], 252, 4) && close(at(99)[2], 252, 3) && at(100)[2] === 255, 'a gradient runs through its stops in order, whatever order they came in');
  const r = new Raster(101, 101), q = r.createRadialGradient(50.5, 50.5, 0, 50.5, 50.5, 40);
  q.addColorStop(0, '#ffffff'); q.addColorStop(1, '#000000'); r.fillStyle = q; r.fillRect(0, 0, 101, 101);
  ok(r.px[(50 * 101 + 50) * 3] === 255 && close(r.px[(50 * 101 + 70) * 3], 127.5, 1) && r.px[(30 * 101 + 50) * 3] === r.px[(50 * 101 + 70) * 3] && r.px[0] === 0, 'a round one runs out from its middle');
  const a = new Raster(2, 2); a.fillStyle = '#ffffff'; a.fillRect(0, 0, 2, 2); a.fillStyle = 'rgba(0,0,0,.5)'; a.globalAlpha = 0.5; a.fillRect(0, 0, 2, 2);
  ok(close(a.px[0], 191.25, 0.01), 'the alpha of the canvas and of the colour count together');
}
// ---- letters
{
  // measured by Chrome's canvas with the site's own font
  const CHROME = [['660 116px Inter', '-5.8px', '671', 174.385], ['640 36px Inter', '-1px', '$calm', 102.807], ['450 26px Inter', '0px', 'calm pool', 120.06], ['600 38px Inter', '-1.2px', 'would have paid a lower fee.', 487.874], ['450 20px Inter', '0px', 'a what-if, not income · 1,000 trades over 15.6h · 21 dec 2026 utc · rule v4', 689.328], ['620 24px Inter', '0px', 'calmpool.fun/replay', 234.6], ['640 42px Inter', '-1.4px', '0.0976 to 0.0989%', 371.792], ['500 23px Inter', '0px', 'pumpswap\u2019s median', 224.915], ['450 22px Inter', '0px', '5jC1…pump', 122.848], ['640 36px Inter', '-1px', '$WAWAToTe.Yo', 264.219], ['450 26px Inter', '0px', '"Quöted" & AV To, <PÉPÉ>', 332.914]];
  const c = new Raster(10, 10), off = CHROME.map(([f, s, t, w]) => { c.font = f; c.letterSpacing = s; return Math.abs(c.measureText(t).width - w); });
  ok(Math.max(...off) < 0.12, `text is as wide as Chrome sets it, kerning included (at most ${Math.max(...off).toFixed(3)} px off over ${CHROME.length} lines)`);
  const FULL = [...Array(95).keys()].map((i) => String.fromCharCode(32 + i)).join('');
  ok(drawable(FULL) && drawable('…·\u2019\u2018“”–—€™×÷éüñçßøÅŒ') && drawable('e\u0301'), 'the font has plain text, accents and the card\u2019s own marks; an accent on its own joins its letter');
  ok(['狗', '🐸', 'שלום', 'مرحبا', 'Привет', 'q\u0301', '\u202e', '\u200b', '\ufffd', '\ud800', '\u0000', 'ok 狗'].every((s) => !drawable(s)) && drawable(''), 'and says so when it lacks one');
  const t = (s, o = {}) => drawn(300, 60, (g) => { g.font = '600 40px Inter'; Object.assign(g, o); g.fillText(s, o.textAlign === 'right' ? 290 : 10, 45); });
  ok(throws(() => t('狗')) && throws(() => c.measureText('🐸')), 'a letter it lacks is never drawn as something else');
  const blank = [...FULL].filter((x) => t(x).sum < 3), l = t('l');
  ok(blank.join('') === ' ', 'every other letter leaves a mark');
  let rows = 0; for (let y = 0; y < 60; y++) if (l.at(14, y) > 0.9) rows++;
  ok(rows >= 28 && rows <= 31 && l.at(14, 46) === 0 && t('o').at(21, 30) === 0 && t('p').at(14, 50) > 0.9, 'letters stand on the line, are as tall as they should be, and have their holes');
  const right = t('calm', { textAlign: 'right' }), left = t('calm');
  const ends = (d) => { let a = 300, b = 0; for (let y = 0; y < 60; y++) for (let x = 0; x < 300; x++) if (d.at(x, y) > 0.2) { a = Math.min(a, x); b = Math.max(b, x); } return [a, b]; };
  ok(close(right.sum, left.sum, 12) && ends(right)[1] <= 290 && ends(right)[1] >= 284 && ends(left)[0] >= 10 && ends(left)[0] <= 13, 'text set to the right ends there');
  ok(t('calm', { font: '660 40px Inter' }).sum > t('calm', { font: '450 40px Inter' }).sum * 1.2, 'a heavier weight is heavier');
}
// ---- what it will not do
{
  const c = new Raster(8, 8);
  ok(throws(() => { c.shadowBlur = 4; }) && throws(() => { c.filter = 'x'; }) && throws(() => c.bezierCurveTo(1, 2, 3, 4, 5, 6)) && throws(() => c.drawImage()), 'a property or a call it does not have throws, so the card cannot quietly lose a part');
  ok(throws(() => { c.font = '450 20px Arial'; c.measureText('a'); }) && throws(() => { c.font = '800 20px Inter'; c.measureText('a'); }) && throws(() => { c.font = '450 20px Inter'; c.letterSpacing = '1em'; c.measureText('a'); }), 'so do another font, a weight the card does not use and a spacing it cannot read');
  ok(throws(() => { c.beginPath(); c.moveTo(1, 1); c.lineTo(5, 1); c.lineTo(5, 5); c.stroke(); }) && throws(() => c.createRadialGradient(0, 0, 1, 5, 5, 9)) && throws(() => { c.letterSpacing = '0px'; c.textAlign = 'center'; c.fillText('a', 1, 1); }) && throws(() => c.fillRect(NaN, 0, 1, 1)), 'so do a sharp corner, an uneven gradient, centred text and a point that is no number');
}
// ---- the file
{
  const crcOf = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
  const read = (b) => {
    if (b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a png');
    let o = 8, w = 0, h = 0; const idat = [], names = [];
    while (o < b.length) { const n = b.readUInt32BE(o), type = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n); if (crcOf(b.subarray(o + 4, o + 8 + n)) !== b.readUInt32BE(o + 8 + n)) throw new Error(`crc of ${type}`); names.push(type); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); if (d.subarray(8).join() !== '8,2,0,0,0') throw new Error('header'); } if (type === 'IDAT') idat.push(d); o += 12 + n; }
    const raw = inflateSync(Buffer.concat(idat)), s = w * 3, out = new Uint8Array(s * h);
    if (raw.length !== (s + 1) * h || names.join() !== 'IHDR,sRGB,IDAT,IEND') throw new Error('shape');
    for (let y = 0; y < h; y++) for (let i = 0, f = raw[y * (s + 1)]; i < s; i++) { const a = i < 3 ? 0 : out[y * s + i - 3], u = y ? out[(y - 1) * s + i] : 0; if (f !== 1 && f !== 2) throw new Error('filter'); out[y * s + i] = raw[y * (s + 1) + 1 + i] + (f === 1 ? a : u); }
    return { w, h, out };
  };
  let n = 7; const noise = Uint8Array.from({ length: 37 * 23 * 3 }, () => (n = (n * 16807) % 2147483647) & 255), a = read(png(37, 23, noise));
  ok(a.w === 37 && a.h === 23 && Buffer.compare(a.out, noise) === 0, 'a picture of noise comes back byte for byte, every checksum right');
  const c = new Raster(64, 48), g = c.createLinearGradient(0, 0, 64, 48); g.addColorStop(0, '#102030'); g.addColorStop(1, '#f0e0d0'); c.fillStyle = g; c.fillRect(0, 0, 64, 48); const b = read(c.png());
  ok(b.w === 64 && b.h === 48 && Buffer.compare(b.out, c.rgb()) === 0 && b.out.every((v, i) => Math.abs(v - c.px[i]) <= 0.5), 'and a drawing as it was drawn, to the nearest step');
  ok(throws(() => png(4, 4, new Uint8Array(5))), 'too few bytes are no picture');
}
console.log(`raster: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
