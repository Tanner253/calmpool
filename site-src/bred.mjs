// "Bred for this pool": a rule the loop breeds for one pool on request, from the Fee Lab's
// /lab/<address>. Shared by the page (site-src/fee-lab.mjs), the request function
// (site-src/breed-api.mjs), the share page and plate (site-src/og-lab.mjs) and the loop's queue
// (loop/lib/breed-queue.mjs).
//
// The test of a pool is the board's (site-src/lab-board.mjs): $25,000 of liquidity, a pool type whose
// fee is read from chain, at most 10x its liquidity traded a day, a day of history, a price range
// within 10x; then, in the function and again in the loop, its fee read from chain. The breeding is
// the board's too (loop/lib/lab-board.mjs breedOnPool): the loop's genetic search, no Claude, from the
// live generation, on the earlier three quarters of the pool's 6-hour windows, the latest quarter held
// out, and the loop's gate (the bred rule stands only if it beats the live generation there).
//
// A result, /data/bred/<pool address>.json:
//   { v, q, name, dex, fee, feeDynamic, at, gen, hours, eNet, fNet, r,
//     bred: { net, flat, hours, kept, genome, hash, describe, chart: { rule: [..], flat: [..], held } } }
// or, when the loop's own check passed it over, { v, q, name, at, skip }. Nets are in cents a day per
// $10,000 of liquidity (the same number as basis points a day).
import { passOver, MIN_HOURS, MAX_RANGE, MIN_TVL, MAX_TURNOVER, usd, utc } from './lab-board.mjs';
import { prepare, roman, pct, VENUE_NAME } from './fee-lab-core.mjs';
import { siteOrigin, siteHost } from './origin.mjs';

export const DAILY = 10; // pools bred a day, first come first served
export const REDO_DAYS = 7; // a pool bred within this many days isn't bred again
export const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const EIDOSPF_ID = '2134027373989507072'; // @eidospf's numeric X id (public profile data)

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dollars = (v) => `$${Math.round(v).toLocaleString('en-US')}`;

/** The highest high over the lowest low of the candles the replay uses. */
export function priceRange(candles, hours) {
  const t1 = candles.at(-1)[0], use = candles.filter((c) => c[0] > t1 - hours * 3600);
  const hi = Math.max(...use.map((c) => c[2])), lo = Math.min(...use.map((c) => c[3]));
  return lo > 0 ? hi / lo : Infinity;
}

/** Why the pool can't be bred, in words, or '' (every test but the fee, which needs the chain). */
export function breedCheck(data, now = Date.now()) {
  const p = data?.pool;
  if (!p?.address || !Array.isArray(data.candles)) return 'no pool was found for that address';
  const why = passOver({ tvl: p.tvlUsd, vol24: p.vol24Usd, dex: p.dex });
  if (why === 'liquidity') return `it has ${dollars(p.tvlUsd || 0)} of liquidity; breeding needs ${dollars(MIN_TVL)}`;
  if (why.startsWith('turnover')) return `it trades ${Math.round(p.vol24Usd / p.tvlUsd)}x its liquidity a day, past the ${MAX_TURNOVER}x the replay models`;
  if (why.startsWith('venue')) return `its fee can't be read from chain for this pool type (${VENUE_NAME[p.dex] || p.dex}); breeding covers Orca, Raydium, Raydium CLMM, Meteora DLMM, PumpSwap and pump.fun curve pools`;
  if (why) return why.replace(/^[a-z]+: /, '');
  const born = Date.parse(p.createdAt || '');
  if (born && now - born < MIN_HOURS * 3600_000) return 'it is under a day old';
  const prep = prepare(data, 3000);
  if (prep.error) return prep.error;
  const hours = prep.windows * 6;
  if (hours < MIN_HOURS) return `it has ${hours} hours of trading to replay; breeding needs ${MIN_HOURS}`;
  if (priceRange(data.candles, hours) > MAX_RANGE) return `its price moved more than ${MAX_RANGE}x in the replay, outside what the replay models`;
  return '';
}

/** A result still current: bred within REDO_DAYS (a pass-over is retried after a day). */
export function current(rec, now = Date.now()) {
  if (!rec?.at) return false;
  const age = now - rec.at * 1000;
  return rec.skip ? age < 24 * 3600_000 : age < REDO_DAYS * 24 * 3600_000;
}

export const linkOf = (rec) => `${siteOrigin()}/lab/${rec.q}?b=1`;
export const dmOf = (rec) => `https://x.com/messages/compose?recipient_id=${EIDOSPF_ID}&text=${encodeURIComponent(`Hi @eidospf, I'd like the rule bred for ${rec.name} as a live Eidos pool.\nResult: ${linkOf(rec)}`)}`;
const train = (b) => b.chart ? (b.chart.rule.length - b.chart.held) * 6 : null;

/** The page's and the preview's words. */
export function bredText(rec) {
  const b = rec.bred, d = b.net - b.flat;
  const who = b.kept ? `Eidos Gen ${roman(rec.gen)} (the gate kept it: no bred rule beat it)` : 'a rule bred for it';
  return {
    title: `${rec.name} · bred for this pool · Fee Lab`,
    head: d >= 0
      ? `On trades it never saw, ${b.kept ? `Eidos Gen ${roman(rec.gen)}` : 'a rule bred for this pool'} netted its LPs ${usd(b.net)} a day per $10,000, ${usd(d)} more than its flat ${pct(rec.fee)} fee.`
      : `On trades it never saw, its flat ${pct(rec.fee)} fee did better than ${b.kept ? `Eidos Gen ${roman(rec.gen)}` : 'the rule bred for it'}: ${usd(b.flat)} a day per $10,000, against ${usd(b.net)}.`,
    desc: `${rec.name}: ${who} netted LPs ${usd(b.net)} a day per $10,000 on its last ${b.hours} hours of real trades, held out from the breeding, against ${usd(b.flat)} at its flat ${pct(rec.fee)} fee. Simulated on real trades, not a forecast.`,
  };
}

/** The window chart: each 6-hour window's net for the rule and the flat fee; held-out windows shaded. */
export function chartSvg(b, { w = 600, h = 190, ink = 'currentColor', violet = '#6a3bd8', font = 'JetBrains Mono, monospace', labels = true } = {}) {
  const c = b.chart;
  if (!c || !c.rule.length) return '';
  const n = c.rule.length, L = 8, R = 8, T = labels ? 22 : 6, B = labels ? 22 : 6, pw = w - L - R, ph = h - T - B;
  const vals = [...c.rule, ...c.flat, 0];
  const hi = Math.max(...vals), lo = Math.min(...vals), span = hi - lo || 1;
  const y = (v) => T + ((hi - v) / span) * ph, slot = pw / n, bw = Math.max(2, Math.min(18, slot * 0.32));
  const out = [];
  const hx = L + (n - c.held) * slot;
  out.push(`<rect x="${hx.toFixed(1)}" y="${labels ? T - 14 : 0}" width="${(L + pw - hx).toFixed(1)}" height="${labels ? ph + 14 : h}" fill="${violet}" fill-opacity="0.08"/>`);
  if (labels) {
    out.push(`<text x="${(hx + 6).toFixed(1)}" y="${T - 4}" font-family="${font}" font-size="10" fill="${ink}" fill-opacity="0.7">held out</text>`);
    out.push(`<text x="${L}" y="${T - 4}" font-family="${font}" font-size="10" fill="${ink}" fill-opacity="0.7">bred on</text>`);
  }
  out.push(`<line x1="${L}" x2="${L + pw}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="${ink}" stroke-opacity="0.35"/>`);
  for (let i = 0; i < n; i++) {
    const x0 = L + i * slot + slot / 2;
    for (const [v, dx, fill, op] of [[c.rule[i], -bw - 1, violet, 0.95], [c.flat[i], 1, ink, 0.35]]) {
      const a = y(Math.max(0, v)), z = y(Math.min(0, v));
      out.push(`<rect x="${(x0 + dx).toFixed(1)}" y="${a.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, z - a).toFixed(1)}" fill="${fill}" fill-opacity="${op}"/>`);
    }
  }
  if (labels) out.push(`<text x="${L}" y="${h - 6}" font-family="${font}" font-size="10" fill="${ink}" fill-opacity="0.7">${n} windows of 6 hours, oldest first · ${usd(hi)} to ${usd(lo)} a day per $10k</text>`);
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Net to LPs in each 6-hour window, the rule against the flat fee; the last ${c.held} held out from the breeding">${out.join('')}</svg>`;
}

/** The block on /lab/<address>, from a result (or a pass-over). */
export function bredHtml(rec) {
  if (rec.skip) return `<p class="caps">Bred for this pool</p><p class="fl-sub">The loop checked ${esc(rec.name || 'this pool')} on ${esc(utc(rec.at))} and passed it over: ${esc(rec.skip)}.</p>`;
  const b = rec.bred, t = bredText(rec), d = b.net - b.flat;
  const fee = `${pct(rec.fee)}${rec.feeDynamic ? ' <small>dynamic fee: base shown</small>' : ''}`;
  return `<p class="caps">Bred for this pool</p>
<h3 class="fl-bred-head">${esc(t.head)}</h3>
<p class="fl-sub">The loop&rsquo;s genetic search (no Claude) bred rules from Eidos Gen ${roman(rec.gen)} on this pool&rsquo;s earlier ${train(b) ?? rec.hours - b.hours} hours of real trades, then scored the result on its last ${b.hours} hours, which the breeding never saw. ${b.kept ? `The gate kept Gen ${roman(rec.gen)}: no bred rule beat it on those held-out trades.` : `It beat Gen ${roman(rec.gen)} there, so it stands.`}</p>
<figure class="fl-bred-chart">${chartSvg(b, { h: 160, labels: false })}<figcaption><span class="k-rule">${b.kept ? `Gen ${roman(rec.gen)}` : 'bred rule'}</span> <span class="k-flat">flat ${pct(rec.fee)}, its fee</span> <span class="k-held">held out</span><br>Net to LPs in each 6-hour window, oldest first${b.chart ? `, from ${usd(Math.max(...b.chart.rule, ...b.chart.flat, 0))} to ${usd(Math.min(...b.chart.rule, ...b.chart.flat, 0))} a day per $10k` : ''}.</figcaption></figure>
<dl class="fl-bred-facts">
<div><dt>Held-out net, a day per $10k</dt><dd>${usd(b.net)} <small>against ${usd(b.flat)} at its fee · ${d >= 0 ? '+' : '−'}${usd(Math.abs(d)).replace(/^−/, '')}</small></dd></div>
<div><dt>Its fee, read from chain</dt><dd>${fee}</dd></div>
<div><dt>The rule</dt><dd><small>${esc(b.describe || '')}</small></dd></div>
<div><dt>Genome</dt><dd><code title="sha256 of the genome bytes">sha256 ${esc(String(b.hash || '').slice(0, 16))}&hellip;</code></dd></div>
</dl>
<p class="fl-note">Simulated on real trades, not a forecast. Bred ${esc(utc(rec.at))}.</p>
<p class="fl-bred-ctas"><a class="btn solid" href="${esc(dmOf(rec))}" target="_blank" rel="noopener">Want this as a live Eidos pool? DM @eidospf</a> <a class="btn" href="https://x.com/intent/post?text=${encodeURIComponent(`${t.head} A rule bred for ${rec.name} by Eidos, scored on held-out trades:`)}&url=${encodeURIComponent(linkOf(rec))}" target="_blank" rel="noopener">Post on X</a></p>`;
}

/** The 1200x630 plate for a bred result. */
export function bredSvg(rec, { W = 1200, H = 630 } = {}) {
  const INK = '#efe6d6', SUB = '#b9aebf', LABEL = '#b8a1ef', VIOLET = '#6a3bd8', BG = '#141018';
  const b = rec.bred, out = [];
  const T = (x, y, t, o = {}) => out.push(`<text x="${x}" y="${y}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''} font-family="${o.font || 'JetBrains Mono'}"${o.weight ? ` font-weight="${o.weight}"` : ''} font-size="${o.size || 16}"${o.ls ? ` letter-spacing="${o.ls}"` : ''} fill="${o.fill || SUB}">${esc(t)}</text>`);
  out.push(`<rect width="${W}" height="${H}" fill="${BG}"/>`, `<rect x="0" y="0" width="${W}" height="3" fill="${VIOLET}"/>`);
  out.push(`<line x1="70" y1="${H - 66}" x2="${W - 70}" y2="${H - 66}" stroke="${INK}" stroke-opacity="0.14"/>`);
  T(70, H - 32, `${siteHost()}/LAB`.toUpperCase(), { font: 'Cinzel', weight: 500, size: 17, ls: 4, fill: INK });
  T(W - 70, H - 32, 'simulated on real trades, not a forecast', { size: 15, anchor: 'end' });
  T(70, 66, 'FEE LAB  ·  BRED FOR THIS POOL', { font: 'Cinzel', weight: 500, size: 17, ls: 3.2, fill: LABEL });
  const name = String(rec.name).length > 26 ? `${String(rec.name).slice(0, 25)}…` : String(rec.name);
  T(70, 130, name, { font: 'EB Garamond', weight: 500, size: name.length > 18 ? 50 : 60, fill: INK });
  T(70, 168, `bred on its earlier ${train(b) ?? rec.hours - b.hours} h of trades, scored on its last ${b.hours} h, held out`, { size: 17 });
  T(70, 232, 'HELD-OUT NET TO LPS, A DAY PER $10,000', { font: 'Cinzel', weight: 500, size: 15, ls: 2.6, fill: LABEL });
  const rows = [[b.kept ? `Gen ${roman(rec.gen)} (kept)` : 'Bred rule', b.net, true], [`Flat ${pct(rec.fee)}`, b.flat, false]];
  const max = Math.max(1, ...rows.map(([, v]) => Math.abs(v)));
  rows.forEach(([label, v, mine], i) => {
    const y = 254 + i * 80, w = Math.max(3, (Math.abs(v) / max) * 250);
    T(70, y + 34, label, { font: 'EB Garamond', weight: 500, size: 28, fill: mine ? INK : SUB });
    out.push(`<rect x="290" y="${y + 8}" width="${w.toFixed(1)}" height="32" fill="${mine ? VIOLET : INK}" fill-opacity="${mine ? 0.9 : 0.22}"/>`);
    T(290 + w + 14, y + 34, usd(v), { size: 24, fill: INK });
  });
  const d = b.net - b.flat;
  T(70, 460, d >= 0 ? `${usd(d)} a day more per $10,000 than its own fee` : `its own fee did better, by ${usd(-d)} a day per $10,000`, { font: 'EB Garamond', size: 28, fill: d >= 0 ? LABEL : SUB });
  T(70, 496, `its fee read from chain${rec.feeDynamic ? ' (dynamic: base shown)' : ''} · genome sha256 ${String(b.hash || '').slice(0, 12)}…`, { size: 14 });
  const chart = chartSvg(b, { w: 440, h: 270, ink: INK, violet: '#8f6cf0', font: 'JetBrains Mono' });
  if (chart) out.push(chart.replace('<svg ', `<svg x="${W - 70 - 440}" y="206" width="440" height="270" `));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

/* ─────────────── /lab/bred: every rule bred for one pool ───────────────
   Requested pools and the daily board's. The loop writes /data/bred-index.json after each breeding
   run and each board (loop/lib/breed-queue.mjs); the page is rendered from it on the server
   (site-src/og-lab.mjs), so nothing loads late or moves. */

/** The index: every pool's bred result, newest first; pools passed over are left out. */
export function galleryOf(recs, now = Date.now()) {
  const items = recs.filter((r) => r && ADDR.test(String(r.q)) && r.bred && !r.skip)
    .sort((a, b) => b.at - a.at)
    .map((r) => ({ q: r.q, name: r.name, dex: r.dex, fee: r.fee, feeDynamic: Boolean(r.feeDynamic), net: r.bred.net, flat: r.bred.flat, hours: r.bred.hours, kept: Boolean(r.bred.kept), at: r.at, from: r.from === 'board' ? 'board' : 'request' }));
  return { v: 1, at: Math.floor(now / 1000), items };
}
const signedUsd = (c) => (c > 0 ? `+${usd(c)}` : usd(c));
const dayOf = (t) => new Date(t * 1000).toISOString().slice(0, 10);
export function galleryText(idx) {
  const items = idx?.items || [], wins = items.filter((i) => i.net > i.flat).length;
  return {
    title: 'Bred for each pool · Fee Lab · Eidos',
    desc: items.length
      ? `${items.length} Solana pool${items.length === 1 ? '' : 's'} with a fee rule bred for it, on request or from the daily board. The bred rule beat the pool's own fee on ${wins} of ${items.length}, on held-out trades. Simulated on real trades, not a forecast.`
      : 'Every fee rule the Fee Lab bred for one Solana pool, on request or from the daily board, newest first. Simulated on real trades, not a forecast.',
  };
}
export function galleryHtml(idx) {
  const items = idx?.items || [];
  if (!items.length) return '<p class="lb-sum">No pool has been bred yet. <a href="/lab">Breed one for your pool &rarr;</a></p>';
  const wins = items.filter((i) => i.net > i.flat).length, asked = items.filter((i) => i.from !== 'board').length, daily = items.length - asked;
  const rows = items.map((i) => {
    const d = i.net - i.flat, href = `/lab/${i.q}?b=1`;
    return `<tr class="${d > 0 ? 'win' : d < 0 ? 'loss' : ''}">
<th scope="row"><a class="lb-name" href="${esc(href)}">${esc(i.name || `${i.q.slice(0, 4)}…${i.q.slice(-4)}`)}</a><small>${esc(VENUE_NAME[i.dex] || i.dex || '')}<span class="lb-mfee"> · ${pct(i.fee)}${i.feeDynamic ? ' base' : ''}</span></small></th>
<td>${pct(i.fee)}${i.feeDynamic ? '<small>dynamic fee: base shown</small>' : ''}</td>
<td>${usd(i.net)}${i.kept ? '<small>kept Gen I</small>' : ''}</td><td>${usd(i.flat)}</td><td class="lb-d">${signedUsd(d)}</td>
<td><time datetime="${dayOf(i.at)}">${dayOf(i.at)}</time><small>${i.from === 'board' ? 'from the daily board' : 'requested'}</small></td>
<td><a href="${esc(href)}">Result <small>${i.hours}h held out</small></a></td></tr>`;
  }).join('\n');
  return `<p class="lb-sum">${items.length} pool${items.length === 1 ? '' : 's'} bred (${asked} requested, ${daily} from the daily board); the rule bred for each beat its own fee on ${wins} of ${items.length}, on held-out trades.</p>
<p class="lb-run">Simulated on real trades, not a forecast. Each pool&rsquo;s fee read from chain. Wins and losses are both shown. <a href="/lab">Breed one for your pool &rarr;</a></p>
<div class="fl-table-w"><table class="fl-table lb-table">
<caption class="caps">LP net per $10,000 of liquidity, per day, on held-out trades · newest first</caption>
<thead><tr><th scope="col">Pool</th><th scope="col">Its fee</th><th scope="col">Bred <small>held out</small></th><th scope="col">Its fee, flat <small>same trades</small></th><th scope="col">Difference</th><th scope="col">Bred <small>and why</small></th><th scope="col"><span class="vh">Result</span></th></tr></thead>
<tbody>
${rows}
</tbody></table></div>`;
}
