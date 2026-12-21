// The Fee Lab board (/lab/board): on the most-traded Solana pools, the live Eidos generation and a
// rule bred for each pool, against that pool's own fee as read from chain. Pure parts shared by the
// loop job that builds it once a day (loop/lib/lab-board.mjs), the server function that serves its
// page and preview (site-src/og-lab.mjs) and the tests: no network, no simulator here.
// Figures are LP net per $10,000 of liquidity a day, in cents, from the Fee Lab's replay
// (site-src/fee-lab-core.mjs): Gen I and the flat fee over the pool's latest 6-hour windows; the bred
// rule and the flat fee again over the windows the breeding never saw (the latest quarter).
import { roman, pct, VENUE_NAME } from './fee-lab-core.mjs';
import { siteHost } from './origin.mjs';

export const BOARD_SIZE = 20;
// Liquidity the board asks of a pool. Many of the day's busiest pools hold next to nothing (the
// liquidity pulled, or volume traded in a pool nobody provides to): there are no LPs to compare, and
// the replay refuses a pool without liquidity. Over MAX_TVL, GeckoTerminal's figure is broken.
export const MIN_TVL = 25_000, MAX_TVL = 1e9;
// The pool types whose fee the board reads from chain (loop/lib/pool-fees.mjs).
export const READABLE = new Set(['orca', 'raydium-clmm', 'meteora', 'pumpswap', 'raydium', 'pump-fun']);
// The replay's range. A pool needs four 6-hour windows (a day) so the breeding has three to learn on
// and one held out. Inside the replay the price must stay within a 10x range: a launch or a collapse
// in the window (a new coin's first trades) is outside what an arbitrage replay models. A net beyond
// $500 a day per $10,000 (5% a day) for any rule, over the replay or in any one 6-hour window, is
// treated the same way: the replay takes each one-minute candle's high and low for the market price,
// so a wick from one big trade in the pool itself reads as a market move that arbitrage pays a
// volatility-raised fee on.
export const MIN_HOURS = 24, MAX_RANGE = 10, MAX_NET = 50_000;
// The replay models a full-range pool holding the pool's liquidity, and replays real trade sizes as
// fractions of it. A concentrated pool trading many times its liquidity a day moves far less per trade
// than that full-range stand-in would, so past MAX_TURNOVER the replay's price swings, and the fees a
// dynamic rule takes from them, are the model's, not the pool's.
export const MAX_TURNOVER = 10;

/** Why the board passes over this candidate before reading it, or ''. */
export function passOver(c) {
  if (!(c.tvl >= MIN_TVL)) return 'liquidity';
  if (c.tvl > MAX_TVL) return 'broken: its liquidity figure on GeckoTerminal looks broken';
  if (c.vol24 / c.tvl > MAX_TURNOVER) return `turnover: trades ${Math.round(c.vol24 / c.tvl)}x its liquidity a day`;
  if (!READABLE.has(c.dex)) return 'venue: a pool type whose fee the board can\'t read from chain';
  return '';
}
export const replayable = (c) => !passOver(c);

/**
 * The board from the candidates (most traded first) and what the loop made of each:
 * results: Map address → { row } or { skip: reason }. Rows are the first BOARD_SIZE pools with a
 * result, sorted by Gen I's difference from the flat fee, wins and losses alike.
 */
export function buildBoard(candidates, results, { at, size = BOARD_SIZE } = {}) {
  const rows = [], skipped = [];
  for (const c of candidates) {
    if (rows.length >= size) break;
    const why = passOver(c);
    if (why) { skipped.push({ name: c.name, dex: c.dex, reason: why }); continue; }
    const got = results.get(c.address);
    if (!got) continue;
    if (got.skip || !got.row) { skipped.push({ name: c.name, dex: c.dex, reason: got.skip || 'read: no result' }); continue; }
    rows.push(got.row);
  }
  rows.sort((a, b) => b.diff - a.diff || b.vol24 - a.vol24);
  const gens = [...new Set(rows.map((r) => r.gen))];
  return {
    at, gen: gens.length === 1 ? gens[0] : Math.max(0, ...gens), total: rows.length,
    wins: rows.filter((r) => r.diff > 0).length, bredWins: rows.filter((r) => r.bred?.diff > 0).length, rows, skipped,
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const usd = (c) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (c) => (c > 0 ? `+${usd(c)}` : usd(c));
export const utc = (t) => `${new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
export const summary = (b) => `Gen ${roman(b.gen)} beat the flat fee on ${b.wins} of ${b.total}; a rule bred for each pool beat it on ${b.bredWins} of ${b.total}, on held-out trades`;
export const linkOf = (r) => `/lab/${r.q}?r=${encodeURIComponent(r.r)}&n=${encodeURIComponent(r.name)}&p=board`;
// Each pool's replay is its own latest 6-hour windows (the same result its /lab link shows): 24 hours
// on a busy pool, more on a quieter one (the read is its last 2,000 one-minute candles with trades).
export const hoursNote = (rows) => {
  const hs = rows.map((r) => r.hours), lo = Math.min(...hs), hi = Math.max(...hs);
  return lo === hi ? `the last ${lo} hours` : `each pool's last ${lo} to ${hi} hours`;
};
const feeCell = (r) => `${pct(r.fee)}${r.feeDynamic ? '<small>dynamic fee: base shown</small>' : ''}`;
const GROUPS = [
  [/^venue/, 'of a pool type whose fee the board can\'t read from chain'],
  [/^fee/, 'whose fee could not be read from chain'],
  [/^history/, `with under ${MIN_HOURS} hours of trading`],
  [/^range/, 'outside what the replay models (a 10× price range, or a 6-hour window beyond $500 a day)'],
  [/^broken/, 'with a broken liquidity figure on GeckoTerminal'],
  [/^turnover/, 'trading over 10× their liquidity a day, past what the full-range replay models'],
];

/** The pools passed over on the way to the board, by reason. */
export function skippedHtml(b) {
  const sk = b.skipped || [], name = (s) => `${esc(s.name)} <small>${esc(VENUE_NAME[s.dex] || s.dex)}</small>`;
  const thin = sk.filter((s) => s.reason === 'liquidity').length;
  const groupOf = (s) => GROUPS.findIndex(([re]) => re.test(s.reason));
  const rest = sk.filter((s) => s.reason !== 'liquidity' && groupOf(s) < 0);
  const groups = [...GROUPS.map(([, label], i) => [label, sk.filter((s) => s.reason !== 'liquidity' && groupOf(s) === i)]), ['that could not be read this time', rest]];
  const parts = [thin ? `${thin} with under $${MIN_TVL.toLocaleString('en-US')} of liquidity` : '', ...groups.filter(([, l]) => l.length).map(([label, l]) => `${l.length} ${label}: ${l.map(name).join(', ')}`)].filter(Boolean);
  return parts.length ? `<p class="lb-note">Busier pools passed over on the way to ${b.total}: ${parts.join('; ')}.</p>` : '';
}

/** The board's section of the page: the summary, the run, the table. Server-rendered, so nothing moves. */
export function boardHtml(b) {
  if (!b?.rows?.length) return '<p class="lb-sum">The first board run hasn&rsquo;t finished yet. It runs once a day; check back soon.</p>';
  const G = `Gen ${roman(b.gen)}`;
  const rows = b.rows.map((r) => `<tr class="${r.diff > 0 ? 'win' : r.diff < 0 ? 'loss' : ''}">
<th scope="row"><a class="lb-name" href="${esc(linkOf(r))}">${esc(r.name)}</a><small>${esc(VENUE_NAME[r.dex] || r.dex)}<span class="lb-mfee"> · ${pct(r.fee)}${r.feeDynamic ? ' base' : ''}</span></small></th>
<td>${feeCell(r)}</td>
<td>${usd(r.eNet)}</td><td>${usd(r.fNet)}</td><td class="lb-d">${signed(r.diff)}</td>
<td class="lb-b${r.bred.diff > 0 ? ' win' : ''}">${signed(r.bred.diff)}<small>${usd(r.bred.net)} vs ${usd(r.bred.flat)}${r.bred.kept ? ' · kept Gen I' : ''}</small></td>
<td><a href="${esc(linkOf(r))}">Result <small>${r.hours}h</small></a></td></tr>`).join('\n');
  const [s1, s2] = summary(b).split('; ');
  return `<p class="lb-sum">${esc(s1)}; ${esc(s2)}.</p>
<p class="lb-run">Simulated on ${hoursNote(b.rows)} of real trades, not a forecast. Each pool&rsquo;s fee read from chain. Run ${utc(b.at)}; once a day.</p>
<div class="fl-table-w"><table class="fl-table lb-table">
<caption class="caps">LP net per $10,000 of liquidity, per day · sorted by ${G}&rsquo;s difference</caption>
<thead><tr><th scope="col">Pool</th><th scope="col">Its fee</th><th scope="col">${G}</th><th scope="col">Its fee, flat</th><th scope="col">Difference</th><th scope="col">Bred for it <small>held-out, vs flat</small></th><th scope="col"><span class="vh">Replay</span></th></tr></thead>
<tbody>
${rows}
</tbody></table></div>
${skippedHtml(b)}`;
}

// The plate's fonts are Latin: a name in another script is shown by its pool address instead.
const latin = (s) => /^[ -ɏ -⁯]*$/.test(s);
export function plateName(r) {
  const [base, quote] = String(r.name).split(' / ');
  const b = latin(base) ? base : `${r.q.slice(0, 4)}…${r.q.slice(-4)}`;
  const n = quote ? `${b} / ${latin(quote) ? quote : '?'}` : b;
  return n.length > 18 ? `${n.slice(0, 17)}…` : n;
}

/** The board's 1200×630 plate: the X and Y line and the top five rows. */
export function boardSvg(b, { W = 1200, H = 630 } = {}) {
  const INK = '#efe6d6', SUB = '#b9aebf', LABEL = '#b8a1ef', VIOLET = '#6a3bd8', BG = '#141018';
  const out = [];
  const T = (x, y, t, o = {}) => out.push(`<text x="${x}" y="${y}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''} font-family="${o.font || 'JetBrains Mono'}"${o.weight ? ` font-weight="${o.weight}"` : ''} font-size="${o.size || 16}"${o.ls ? ` letter-spacing="${o.ls}"` : ''} fill="${o.fill || SUB}">${esc(t)}</text>`);
  const H2 = (x, t, anchor = 'end') => T(x, 248, t, { font: 'Cinzel', weight: 500, size: 14, ls: 2.2, fill: LABEL, anchor });
  out.push(`<rect width="${W}" height="${H}" fill="${BG}"/>`, `<rect x="0" y="0" width="${W}" height="3" fill="${VIOLET}"/>`);
  out.push(`<line x1="70" y1="${H - 66}" x2="${W - 70}" y2="${H - 66}" stroke="${INK}" stroke-opacity="0.14"/>`);
  T(70, H - 32, `${siteHost()}/LAB/BOARD`.toUpperCase(), { font: 'Cinzel', weight: 500, size: 17, ls: 4, fill: INK });
  T(W - 70, H - 32, 'fees read from chain · simulated on real trades, not a forecast', { size: 15, anchor: 'end' });
  T(70, 62, `FEE LAB BOARD  ·  ${(b?.total || BOARD_SIZE)} BUSIEST SOLANA POOLS WITH LIQUIDITY`, { font: 'Cinzel', weight: 500, size: 17, ls: 3.2, fill: LABEL });
  if (!b?.rows?.length) {
    T(70, 160, 'Eidos against each pool’s own fee,', { font: 'EB Garamond', weight: 500, size: 52, fill: INK });
    T(70, 224, 'on the most-traded Solana pools.', { font: 'EB Garamond', weight: 500, size: 52, fill: INK });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
  }
  T(70, 118, `Gen ${roman(b.gen)} beat the flat fee on ${b.wins} of ${b.total} pools.`, { font: 'EB Garamond', weight: 500, size: 42, fill: INK });
  T(70, 166, `A rule bred for each pool beat it on ${b.bredWins} of ${b.total}, held out.`, { font: 'EB Garamond', weight: 500, size: 42, fill: INK });
  T(70, 202, `LP net per $10k a day · ${hoursNote(b.rows)} of real trades · ${utc(b.at)}`, { size: 16 });
  H2(70, 'POOL', 'start'); H2(530, 'ITS FEE'); H2(670, `GEN ${roman(b.gen)}`); H2(800, 'FLAT'); H2(950, 'DIFF'); H2(W - 70, 'BRED, HELD OUT');
  b.rows.slice(0, 5).forEach((r, i) => {
    const y = 292 + i * 50;
    out.push(`<line x1="70" y1="${y + 15}" x2="${W - 70}" y2="${y + 15}" stroke="${INK}" stroke-opacity="0.1"/>`);
    T(70, y, plateName(r), { font: 'EB Garamond', weight: 500, size: 28, fill: INK });
    T(530, y, `${pct(r.fee)}${r.feeDynamic ? '*' : ''}`, { size: 20, anchor: 'end' });
    T(670, y, usd(r.eNet), { size: 20, fill: INK, anchor: 'end' });
    T(800, y, usd(r.fNet), { size: 20, anchor: 'end' });
    T(950, y, signed(r.diff), { size: 21, fill: r.diff > 0 ? LABEL : SUB, anchor: 'end' });
    T(W - 70, y, signed(r.bred.diff), { size: 21, fill: r.bred.diff > 0 ? LABEL : SUB, anchor: 'end' });
  });
  if (b.rows.slice(0, 5).some((r) => r.feeDynamic)) T(70, 552, '* dynamic fee: base shown', { size: 14 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

/** The page's title and description for its preview. */
export function boardText(b) {
  if (!b?.rows?.length) return { title: 'Fee Lab board · Eidos', desc: 'Eidos against each pool\'s own fee on the most-traded Solana pools, replayed on real trades once a day.' };
  return {
    // the bred result leads; Gen's own count stays in the description (summary) and on the page
    title: Number.isFinite(b.bredWins)
      ? `A rule bred for each pool beat its own fee on ${b.bredWins} of ${b.total} · Fee Lab board`
      : `Gen ${roman(b.gen)} beat the flat fee on ${b.wins} of ${b.total} · Fee Lab board`,
    desc: `${summary(b)}. Replayed on ${hoursNote(b.rows)} of real trades on the ${b.total} most-traded Solana pools with $25k+ of liquidity, each pool's fee read from chain. LP net per $10,000 a day; simulated, not a forecast.`,
  };
}
