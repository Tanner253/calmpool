// The realized fee: what the $EIDOS pool's live fee rule actually charged on its own swaps, against
// a flat 0.25% on the same trades. Pure functions shared by the loop (loop/lib/realized.mjs, which
// reads the swaps and writes /data/realized.json hourly), the build (the /realized page, baked from
// that file) and the share image (site-src/og-lab.mjs, /api/og/lab/realized).
//
// Each swap's log (program/src/lib.rs) gives its direction, amount in, amount out, the fee it
// charged in ppm, and the fee signal it left. The signal the fee was set from is that one less the
// swap's own impact (client/math.mjs swap: impact = in x 20000 / the input reserve before, capped),
// so it is recovered exactly, and feeOf on it must give the logged fee: every row carries that check.
// Calm or volatile, decided before any numbers were read: calm when the recent price impact the fee
// was set from (the explainer's first input) was below the first point of the genome's impact curve,
// where its fee is still at its quiet rate; volatile otherwise.
import { feeOf, IMPACT_CAP, SIG_CAP } from '../client/math.mjs';
import { siteHost } from './origin.mjs';

export const FLAT_PPM = 2500;
export const ENOUGH = { swaps: 30, each: 10 }; // fewer and the page says it's too early to say anything
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const feeAmt = (amt, ppm) => (amt * BigInt(ppm) + 999_999n) / 1_000_000n; // the program's rounding (up)

/**
 * One swap as the tracker keeps it. ev: { sig, t, slot, dir: 'a2b'|'b2a', amtIn, amtOut, ppm,
 * post: { vol, drift }, xBefore } with BigInt amounts; A is the coin (mintA), B is SOL (mintB).
 * g: the genome live at that slot. Amounts in lamports (SOL) as numbers.
 */
export function rowOf(ev, g) {
  const { amtIn, amtOut, ppm, dir } = ev;
  const fee = feeAmt(amtIn, ppm), flat = feeAmt(amtIn, FLAT_PPM);
  // SOL value of what was paid: a buy pays SOL; a sell pays the coin, valued at the trade's own rate
  const toSol = dir === 'b2a' ? (v) => v : (v) => (amtIn > fee ? (v * amtOut) / (amtIn - fee) : 0n);
  // the signal the fee was set from: the logged one less this swap's impact
  let imp = ev.xBefore > 0n ? (amtIn * 20000n) / ev.xBefore : IMPACT_CAP;
  if (imp > IMPACT_CAP) imp = IMPACT_CAP;
  const i = Number(imp);
  const capped = ev.post.vol >= SIG_CAP || Math.abs(ev.post.drift) >= SIG_CAP;
  const vol = Math.max(0, ev.post.vol - i), drift = ev.post.drift - (dir === 'b2a' ? i : -i);
  const checked = !capped && g ? feeOf(g, vol, drift, dir) === ppm : false;
  return {
    sig: ev.sig, t: ev.t, slot: ev.slot, gen: ev.gen, dir, ppm,
    inSol: Number(toSol(amtIn)), feeSol: Number(toSol(fee)), flatSol: Number(toSol(flat)),
    vol, drift, calm: g ? vol < g.vol[0].x : null, checked,
  };
}

/** Totals over rows: average fee (by count and by SOL traded), fees vs flat, and how often more or less. */
export function totalsOf(rows, solUsd = null) {
  const n = rows.length;
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const inSol = sum('inSol'), fee = sum('feeSol'), flat = sum('flatSol'), extra = fee - flat;
  return {
    swaps: n,
    avgPpm: n ? Math.round(rows.reduce((a, r) => a + r.ppm, 0) / n) : null,
    weightedPpm: inSol > 0 ? Math.round((fee / inSol) * 1e6) : null,
    volumeLamports: inSol, feeLamports: fee, flatLamports: flat, extraLamports: extra,
    extraUsd: solUsd != null ? +((extra / 1e9) * solUsd).toFixed(4) : null,
    more: rows.filter((r) => r.ppm > FLAT_PPM).length, less: rows.filter((r) => r.ppm < FLAT_PPM).length, same: rows.filter((r) => r.ppm === FLAT_PPM).length,
  };
}

/** /data/realized.json from the rows since Gen I went live. */
export function realizedOf(rows, { at, pool, since, solUsd, calmBelow }) {
  const all = totalsOf(rows, solUsd), calm = totalsOf(rows.filter((r) => r.calm === true), solUsd), vol = totalsOf(rows.filter((r) => r.calm === false), solUsd);
  return {
    v: 1, at, pool, since, solUsd, flatPpm: FLAT_PPM, calmBelow,
    enough: all.swaps >= ENOUGH.swaps, splitEnough: calm.swaps >= ENOUGH.each && vol.swaps >= ENOUGH.each,
    checked: rows.filter((r) => r.checked).length,
    all, calm, volatile: vol,
    rows: rows.slice(-500),
  };
}

const pct = (ppm) => (ppm == null ? '—' : `${(ppm / 10000).toFixed(ppm < 1000 ? 3 : 2)}%`);
const sol = (l) => `${l < 0 ? '−' : ''}${(Math.abs(l) / 1e9).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} SOL`;
const usd = (v) => (v == null ? '' : v !== 0 && Math.abs(v) < 0.01 ? `${v < 0 ? '−' : ''}under $0.01` : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const roman = (n) => ['N', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][n] ?? String(n);
const utc = (t) => `${new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The headline, in words (page, preview, image). */
export function realizedText(r) {
  const a = r?.all, g = `Gen ${roman(r?.since?.gen ?? 1)}`;
  if (!a?.swaps) return { title: 'Realized fee · Eidos', head: `No swaps on the $EIDOS pool since ${g} went live yet.`, desc: `What ${g} actually charged on the $EIDOS pool's swaps, against a flat 0.25%. No swaps yet.` };
  if (!r.enough) return { title: 'Realized fee · Eidos', head: `${a.swaps} swap${a.swaps === 1 ? '' : 's'} since ${g} went live: too few to say anything yet.`, desc: `What ${g} actually charged on the $EIDOS pool's own swaps, against a flat 0.25% on the same trades. ${a.swaps} so far; the totals mean something from ${ENOUGH.swaps}.` };
  const head = `On ${a.swaps.toLocaleString('en-US')} swaps since ${g} went live, it charged ${pct(a.weightedPpm)} on average, against a flat 0.25%: ${a.extraLamports >= 0 ? `${sol(a.extraLamports)}${a.extraUsd != null ? ` (${usd(a.extraUsd)})` : ''} more kept by LPs` : `${sol(-a.extraLamports)}${a.extraUsd != null ? ` (${usd(-a.extraUsd)})` : ''} less`}.`;
  return { title: 'Realized fee · Eidos', head, desc: `${head} More than flat on ${a.more} swaps, less on ${a.less}. Read from the pool's own swaps on chain.` };
}

const statRows = (t) => `<tr><th scope="row">Swaps</th><td>${t.swaps}</td></tr>
<tr><th scope="row">Average fee charged <small>by SOL traded · by swap</small></th><td>${pct(t.weightedPpm)} <small>${pct(t.avgPpm)}</small></td></tr>
<tr><th scope="row">Fees charged</th><td>${sol(t.feeLamports)}</td></tr>
<tr><th scope="row">A flat 0.25% on the same trades</th><td>${sol(t.flatLamports)}</td></tr>
<tr><th scope="row">Kept by LPs beyond flat</th><td>${sol(t.extraLamports)}${t.extraUsd != null ? ` <small>${usd(t.extraUsd)}</small>` : ''}</td></tr>
<tr><th scope="row">Gen charged more / less than flat</th><td>${t.more} / ${t.less}${t.same ? ` <small>${t.same} equal</small>` : ''}</td></tr>`;

/** The page's body (between <!--REALIZED--> markers). */
export function realizedHtml(r) {
  if (!r) return '<p class="lb-sum">The tracker&rsquo;s first read hasn&rsquo;t run yet. It runs once an hour.</p>';
  const t = realizedText(r), g = `Gen ${roman(r.since.gen)}`;
  const rows = (r.rows || []).slice().reverse().slice(0, 50).map((x) => `<tr class="${x.ppm > r.flatPpm ? 'win' : x.ppm < r.flatPpm ? 'loss' : ''}"><td><a href="https://solscan.io/tx/${esc(x.sig)}" target="_blank" rel="noopener"><time datetime="${new Date(x.t * 1000).toISOString()}">${esc(utc(x.t))}</time></a></td><td>${x.dir === 'b2a' ? 'buy' : 'sell'}</td><td>${sol(x.inSol)}</td><td>${pct(x.ppm)}</td><td class="lb-d">${sol(x.feeSol - x.flatSol)}</td><td>${x.calm ? 'calm' : 'volatile'}${x.checked ? '' : ' <small>unchecked</small>'}</td></tr>`).join('\n');
  const split = (name, s) => `<div><h3 class="caps">${name}</h3><table class="fl-table rz-stats"><tbody>${statRows(s)}</tbody></table></div>`;
  return `<p class="lb-sum">${esc(t.head)}</p>
<p class="lb-run">Read from the pool&rsquo;s own swaps on chain since ${g} went live (${esc(utc(r.since.t))}). Updated ${esc(utc(r.at))}; once an hour.${r.solUsd ? ` USD at today&rsquo;s SOL price, $${r.solUsd.toFixed(2)}.` : ''} ${r.checked} of ${r.all.swaps} swaps re-checked: the fee recomputed from the rule and the signal equals the fee the program logged.</p>
<table class="fl-table rz-stats"><caption class="caps">All swaps since ${g} went live</caption><tbody>${statRows(r.all)}</tbody></table>
${r.splitEnough ? '' : `<p class="lb-run">Calm and volatile are split below, but with fewer than ${ENOUGH.each} swaps on a side the split says little yet.</p>`}
<div class="rz-split">${split(`Calm <small>impact under ${r.calmBelow} bps</small>`, r.calm)}${split('Volatile', r.volatile)}</div>
${rows ? `<div class="fl-table-w"><table class="fl-table lb-table"><caption class="caps">The latest swaps, newest first</caption><thead><tr><th scope="col">When</th><th scope="col">Side</th><th scope="col">Size</th><th scope="col">Fee</th><th scope="col">vs flat</th><th scope="col">Market</th></tr></thead><tbody>
${rows}
</tbody></table></div>` : ''}`;
}

/** The 1200x630 image. */
export function realizedSvg(r, { W = 1200, H = 630 } = {}) {
  const INK = '#efe6d6', SUB = '#b9aebf', LABEL = '#b8a1ef', VIOLET = '#6a3bd8', BG = '#141018';
  const out = [], t = realizedText(r);
  const T = (x, y, s, o = {}) => out.push(`<text x="${x}" y="${y}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''} font-family="${o.font || 'JetBrains Mono'}"${o.weight ? ` font-weight="${o.weight}"` : ''} font-size="${o.size || 16}"${o.ls ? ` letter-spacing="${o.ls}"` : ''} fill="${o.fill || SUB}">${esc(s)}</text>`);
  out.push(`<rect width="${W}" height="${H}" fill="${BG}"/>`, `<rect x="0" y="0" width="${W}" height="3" fill="${VIOLET}"/>`);
  T(70, 66, `REALIZED FEE  ·  THE $EIDOS POOL  ·  GEN ${roman(r?.since?.gen ?? 1)}`, { font: 'Cinzel', weight: 500, size: 17, ls: 3.2, fill: LABEL });
  // the headline, wrapped
  const words = t.head.split(' '), lines = [];
  let line = '';
  for (const w of words) { if ((line + ' ' + w).trim().length > 46) { lines.push(line.trim()); line = w; } else line += ` ${w}`; }
  if (line.trim()) lines.push(line.trim());
  lines.slice(0, 4).forEach((l, i) => T(70, 130 + i * 52, l, { font: 'EB Garamond', weight: 500, size: 42, fill: INK }));
  const a = r?.all;
  if (a?.swaps && r.enough) {
    const y0 = 130 + Math.min(4, lines.length) * 52 + 30;
    const bars = [[`Gen ${roman(r.since.gen)}`, a.weightedPpm, true], ['Flat', r.flatPpm, false]], max = Math.max(...bars.map((b) => b[1] || 0), 1);
    bars.forEach(([name, v, mine], i) => {
      const y = y0 + i * 52, w = Math.max(3, ((v || 0) / max) * 520);
      T(70, y + 28, name, { font: 'EB Garamond', weight: 500, size: 26, fill: mine ? INK : SUB });
      out.push(`<rect x="230" y="${y + 6}" width="${w.toFixed(1)}" height="30" fill="${mine ? VIOLET : INK}" fill-opacity="${mine ? 0.9 : 0.22}"/>`);
      T(230 + w + 14, y + 30, pct(v), { size: 22, fill: INK });
    });
  }
  out.push(`<line x1="70" y1="${H - 66}" x2="${W - 70}" y2="${H - 66}" stroke="${INK}" stroke-opacity="0.14"/>`);
  T(70, H - 32, `${siteHost()}/REALIZED`.toUpperCase(), { font: 'Cinzel', weight: 500, size: 17, ls: 4, fill: INK });
  T(W - 70, H - 32, r?.at ? `read from the pool's swaps on chain · ${utc(r.at)}` : 'read from the pool\'s swaps on chain', { size: 14, anchor: 'end' });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

/** The page: the template with the body and the words baked in. */
export function realizedPageOf(html, r) {
  const t = realizedText(r);
  const set = (h, re, v) => (re.test(h) ? h.replace(re, v) : h);
  let h = html.replace(/<!--REALIZED-->[\s\S]*?<!--\/REALIZED-->/, () => `<!--REALIZED-->${realizedHtml(r)}<!--/REALIZED-->`);
  h = set(h, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(t.desc)}">`);
  h = set(h, /<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(t.desc)}">`);
  if (r?.at) h = h.replace(/(\/api\/og\/lab\/realized)(\?t=\d+)?/g, `$1?t=${r.at}`);
  return h;
}
