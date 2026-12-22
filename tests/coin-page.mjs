// fee replay, the page (web/replay.html, web-src/coin-words.mjs, coin-card.mjs), offline: what a visitor can paste and
// what never leaves the browser; every sentence against the replay it describes, on real coins; the saved image with
// names made to break it; and the markup.
import { readFileSync, existsSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { readPaste, sayReplay, coinName, shareUrl, num, PASTE_MAX } from '../web-src/coin-words.mjs';
import { fit, drawCard, CARD } from '../web-src/coin-card.mjs';
import { replayCoin } from '../web-src/coin-replay.mjs';
import { readTrades } from '../web-src/coin-reader.mjs';
import { layout, pace, radius } from '../web-src/shadow-river.mjs';
import { SHIPPED } from '../web-src/shadow.mjs';
import { b58 } from '../site-src/venue-legs.mjs';
import { decode, fromHex } from '../client/math.mjs';
import { COINS, real, upstreamOf } from './coin-chain.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const CALM = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump', OTHER = COINS.SOLC.mint, V4 = decode(fromHex(SHIPPED[4]));
const file = (p) => new URL(`../${p}`, import.meta.url), read = (p) => readFileSync(file(p), 'utf8');

// ---- a paste
{
  const good = [CALM, ` ${CALM}\n`, `https://pump.fun/coin/${CALM}`, `ca: ${CALM} lets go`, `https://dexscreener.com/solana/${CALM}?x=1`, `"${CALM}"`, `${CALM} ${CALM}`];
  ok((await Promise.all(good.map(readPaste))).every((r) => r.mint === CALM && !r.why), 'an address, a pump.fun link, or the one address inside any other text gives the coin');
  const says = async (t, re) => { const r = await readPaste(t); return !r.mint && !r.secret && re.test(r.why); };
  ok(await says('', /first/) && await says('  ', /first/) && await says(null, /first/) && await says('hello', /no coin address in that\./) && await says(CALM.slice(0, 30), /not complete/) && await says(`${CALM} ${OTHER}`, /more than one/) && await says('https://pump.fun/board', /in that link/), 'each wrong paste says what was wrong');
  let shaped = 0, held = 0;
  for (let i = 1; i <= 24; i++) {
    const seed = new Uint8Array(32).fill(7); seed[0] = i; // made up here, never a wallet
    const key = Uint8Array.from([...seed, ...ed25519.getPublicKey(seed)]);
    for (const t of [b58(key), `my key ${b58(key)}`, `${CALM} ${b58(key)}`, `[${[...key].join(',')}]`, [...key].join(', '), Buffer.from(key).toString('hex')]) { shaped++; const r = await readPaste(t); if (r.secret && !r.mint && /secret key/.test(r.why) && /not sent/.test(r.why)) held++; }
  }
  ok(held === shaped, `a wallet's secret key is held back in every form it is exported in (${held} of ${shaped})`);
  const words = 'apple river stone cloud maple tiger ocean candle forest silver garden window';
  ok((await Promise.all([words, words.replaceAll(' ', ', '), words.split(' ').map((w, i) => `${i + 1}. ${w}`).join(' '), `${words} ${words}`].map(readPaste))).every((r) => r.secret), 'and so is a seed phrase');
  ok(await says(b58(Uint8Array.from({ length: 64 }, (_, i) => (i * 37 + 5) & 63)), /transaction/), 'a transaction signature is named as one');
  ok((await readPaste(`${'x '.repeat(PASTE_MAX)}${CALM}`)).mint === undefined, 'a very long paste is read only so far');
  // a key broken by whatever a copy can put in it: no half of it may pass for an address
  let cuts = 0, leaked = 0, named = 0;
  for (let i = 1; i <= 12; i++) {
    const seed = Uint8Array.from({ length: 32 }, (_, k) => (k * 41 + i * 97 + k * k * i) & 255), key = b58(Uint8Array.from([...seed, ...ed25519.getPublicKey(seed)]));
    for (let at = 28; at <= 60; at++) for (const gap of [' ', '-', '\n   ', ' \u2026 ']) for (const t of [key.slice(0, at) + gap + key.slice(at), `my key: ${key.slice(0, at)}${gap}${key.slice(at)}`]) { cuts++; const r = await readPaste(t); if (r.mint) leaked++; if (r.secret) named++; }
    for (const t of [key.match(/.{1,43}/g).join('-'), key.match(/.{1,44}/g).join('\n'), key.match(/.{1,11}/g).join(' '), `${key.slice(0, 44)} ${key.slice(45)}`, `${key.slice(0, 44)} ${key.slice(46).match(/.{1,9}/g).join(' ')}`]) { cuts++; if ((await readPaste(t)).mint) leaked++; }
  }
  ok(cuts > 3000 && leaked === 0 && named > 3000, `a secret key in pieces: none of ${cuts} sent any part of it`);
  const hex = 'a1b2c3d4e5f6'.repeat(20).slice(0, 128);
  ok((await Promise.all([hex, `key ${hex}`, `${hex.slice(0, 40)}0${hex.slice(41)} x`].map(readPaste))).every((r) => !r.mint), 'nor a key in hex, with words around it or not');
  const chat = [`$CALM looks good 24h vol 1.2M mc 3M5 ca ${CALM} https://dexscreener.com/solana/abc?maker=9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin`, `https://photon-sol.tinyastro.io/en/lp/${CALM}?handle=4675383f5d9e4b2a8c7d`, `gm. ${CALM}\u200b send it`];
  ok((await readPaste(chat[1])).mint === CALM && (await readPaste(chat[2])).mint === CALM && /more than one/.test((await readPaste(chat[0])).why), 'chart links and chat messages still give the coin');
  // text a link can carry: the time to read it stays small whatever it is
  const slow = [`${Array(40).fill('abc').join('   ')} !`, `${Array(20).fill('abc').join('   ')} !`, new URLSearchParams(`c=${Array(60).fill('abc').join('+++')}+!`).get('c'), `${'1,'.repeat(40)}${' '.repeat(500)}x`, 'a '.repeat(300), `${'9x '.repeat(200)}`, '1'.repeat(600), `${'A1 '.repeat(100)}${CALM}`, 'z'.repeat(600)];
  let worst = 0; for (const t of [...slow, slow[0]]) { const t0 = performance.now(); await readPaste(t); worst = Math.max(worst, performance.now() - t0); }
  ok(worst < 250, `no paste holds the page up: the slowest took ${worst.toFixed(0)} ms`);
  ok(shareUrl('https://calmpool.fun', CALM) === `https://calmpool.fun/replay/${CALM}`, 'the share link carries the coin and nothing else');
}

// ---- the coin's name
ok(coinName({ symbol: 'CC', name: 'Chad Cheese', mint: CALM }).label === '$CC' && coinName({ symbol: 'calm', name: 'Calm', mint: CALM }).name === '' && coinName({ symbol: null, name: 'x\u202ey', mint: CALM }).label === 'xy' && coinName({ symbol: '\u200b', name: null, mint: CALM }).label === '5jC1…pump' && [...coinName({ symbol: 'W'.repeat(99), name: 'W'.repeat(999), mint: CALM }).label].length <= 17, 'a coin always has a label, cleaned and short');

// ---- the words against the replay
const seen = [];
for (const name of Object.keys(COINS)) {
  const c = real(name), t = await readTrades({ page: async (o) => upstreamOf(c.txs, [], true)(o), mint: c.mint, pool: c.pool, rule: V4 });
  const body = { ...t, mint: c.mint, symbol: name, name: null, rule: { v: 4, hex: SHIPPED[4] } }, r = t.state === 'ok' ? replayCoin(body) : null, s = r && sayReplay(r, body);
  if (!s) continue;
  seen.push({ name, r, s });
  const on = r.done.filter((x) => !x.warm), lower = on.filter((x) => x.out > x.pumpOut).length, higher = on.filter((x) => x.out < x.pumpOut).length, range = r.clock.lower.map((x) => Math.round(x * on.length));
  ok(s.n === on.length && s.of === `of ${num(on.length)} trades` && s.window.startsWith(`${num(on.length)} trades over `), `${name}: it says how many trades counted, and over how long`);
  ok(s.hot === lower * 2 < on.length && s.verdict === `would have paid a ${s.hot ? 'higher' : 'lower'} fee`, `${name}: the headline is about the larger side, "${s.big} ${s.of} ${s.verdict}"`);
  if (s.ranged) { const [a, b] = s.hot ? [on.length - range[1], on.length - range[0]] : range; ok(s.big === `${num(a)} to ${num(b)}` && /a range/.test(s.rest) && b >= (s.hot ? higher : lower) && a <= (s.hot ? on.length - lower : lower), `${name}: where the clock matters the headline is a range, and holds the replay on screen`); }
  else ok(s.big === num(s.hot ? higher : lower) && (s.hot ? /lower one/ : /higher one/).test(s.rest), `${name}: the others are counted out loud too`);
  ok(Math.abs(s.split.reduce((x, y) => x + y, 0) - 1) < 1e-9 && s.split.every((x) => x >= 0), `${name}: the bar is every counted trade, once`);
  ok(s.top === '10%' || s.topPpm <= 100_000, `${name}: the highest fee is within the rule's own limit`);
  const by = r.done[r.sum.trigger];
  ok(by ? s.go === r.sum.trigger && s.why.includes(by.sell ? 'sell' : 'buy') && by.fee < r.done[r.sum.top].fee : r.crowd ? s.why === 'several trades together, not one' && s.go === r.sum.top : s.go <= r.sum.top, `${name}: what set it off, "${s.why}"`);
  ok(![s.verdict, s.rest, s.gap, s.why, s.window, s.warm, s.of].some((x) => /undefined|NaN|cheaper|\bfirst\b|sav(e|ing)|earn/i.test(x)), `${name}: no broken words, no claim of income`);
  // the river: every trade stands clear of the one before, however fast they came
  const L = layout(r.done, r.rule, pace(r.done));
  ok(L.xs.every((x, i) => !i || x > L.xs[i - 1]) && L.col.every((v) => v >= r.rule.feeMin * 0.999 && v <= r.rule.feeMax * 1.001) && L.width >= Math.min(r.done.length * 2, 400), `${name}: the river runs forward, ${Math.round(L.width / r.done.length)} px a trade`);
}
ok(seen.length >= 2 && radius(1e9) > radius(1e8), `${seen.length} real coins were put into words`);
ok(sayReplay({ sum: { enough: false, n: 3 }, done: [], clock: {} }, {}) === null, 'too few counted trades: no headline at all');

{
  // the comparison follows the range, at both ends
  const { r, s } = seen[0], at = (median, pumpBps, o = {}) => sayReplay({ ...r, ...o, sum: { ...r.sum, median: median[0], pumpBps }, done: r.done.map((x) => ({ ...x, bps: pumpBps })), clock: { ...r.clock, median, wide: true, ...o.clock } }, { mint: OTHER });
  const a = at([29_300, 76_000], 125);
  ok(a.gap.startsWith('calm\u2019s was 2.3x to 6.1x pumpswap\u2019s.') && a.calm === '2.93 to 7.6%' && a.calmLow === 29_300 && a.calmPpm === 76_000 && !/about [\d.]+x/.test(a.gap), 'a median given as a range is compared as one, and the bar has both its ends');
  ok(/^pumpswap\u2019s was 2x to 4x calm\u2019s\./.test(at([2500, 5000], 100).gap) && /^about the same\./.test(at([9600, 10_300], 100).gap) && /^calm\u2019s was up to 3x pumpswap\u2019s\./.test(at([10_000, 30_000], 100).gap) && /^pumpswap\u2019s was up to 2x calm\u2019s\./.test(at([5000, 10_000], 100).gap) && /^below or above/.test(at([5000, 20_000], 100).gap), 'whichever side its ends fall');
  const steady = at([60_000, 80_000], 100, { clock: { far: false, lower: [0.001, 0.002] } });
  ok(!steady.ranged && !/ to /.test(steady.big) && / to /.test(steady.calm) && /by the clock\./.test(steady.gap), 'a count that hardly moves stays one number, even when the median is a range');
  ok(/4 paid pumpswap nothing\./.test(at([9000, 9001], 100, { free: 4, legs: 0 }).gap) && !/route/.test(at([9000, 9001], 100, { free: 4, legs: 0 }).gap) && s.calmLow <= s.calmPpm, 'trades charged nothing are said to be that, not route steps');
}

// ---- the saved image
{
  const m = (v) => [...v].length * 10;
  ok(fit('abc', 30, m) === 'abc' && fit('abcdef', 40, m) === 'abc…' && fit('abcdef', 5, m) === '' && fit('ab cdef', 40, m) === 'ab…' && fit('😀😀😀😀', 30, m) === '😀😀…', 'text is cut to fit by whole characters');
  // a stand-in canvas: every glyph as wide as its size allows, each text's box kept
  const paint = (say, L, title) => {
    const out = []; let size = 0, gap = 0;
    const g = { addColorStop() {} };
    const ctx = new Proxy({ textAlign: 'left', measureText: (v) => ({ width: [...v].reduce((a, c) => a + size * (/[.,%'\u2019ijl1 ·]/.test(c) ? 0.3 : /[Wmw]/.test(c) ? 0.86 : 0.56) + gap, 0) }), fillText(v, x, y) { const w = this.measureText(v).width, x0 = this.textAlign === 'right' ? x - w : x; out.push({ v, x0, x1: x0 + w, y0: y - size * 0.73, y1: y }); }, createLinearGradient: () => g, createRadialGradient: () => g },
      { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { if (k === 'font') size = +/(\d+(\.\d+)?)px/.exec(v)[1]; else if (k === 'letterSpacing') gap = parseFloat(v); o[k] = v; return true; } });
    drawCard(ctx, { say, L, date: '22 dec 2026 utc', title, mint: title ? '' : CALM });
    return out;
  };
  const clean = (out) => out.every((a) => a.x0 >= 40 && a.x1 <= CARD.width - 40 && a.y0 > 0 && a.y1 < CARD.height) && out.every((a, i) => out.every((b, j) => j <= i || a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0));
  for (const { name, r, s } of seen) {
    const L = layout(r.done, r.rule, pace(r.done)), nasty = { ...s, ...coinName({ symbol: 'W'.repeat(60), name: `\u202e<img src=x onerror=1> ${'W'.repeat(90)}`, mint: CALM }) }, out = paint(s, L), bad = paint(nasty, L);
    ok(clean(out) && clean(bad), `${name}: the card's words never touch or leave it, whatever the coin is called`);
    ok([out, bad].every((o) => o.filter((t) => t.v === '5jC1…pump').length === 1) && paint({ ...s, ...coinName({ mint: CALM }) }, L).filter((t) => t.v === '5jC1…pump').length === 1, `${name}: and the coin's own address, once, so a look-alike's card cannot pass for it`);
    ok(out.some((t) => t.v === s.big) && out.some((t) => /a what-if, not income\.$/.test(t.v) && t.y0 < 560) && out.some((t) => t.v.includes(`rule ${s.rule}`)) && out.some((t) => t.v === 'calmpool.fun/replay') && !bad.some((t) => /\u202e/.test(t.v)), `${name}: the card carries the headline, the what-if, the rule and the address`);
  }
  {
    // a fee that never came near pumpswap's: the card says how far apart they are, in the space between
    const { r, s } = seen[0], flat = { ...s, low: true, times: '4.6x', rates: '', calm: '0.0653%', calmPpm: 653, calmLow: 653, pump: '0.3%', pumpPpm: 3000, top: '0.0766%', topPpm: 766, paid: true }, still = { width: 1200, col: new Float32Array(1201).fill(653) }, out = paint(flat, still);
    ok(clean(out) && out.some((t) => t.v === '4.6x') && !paint(flat, layout(r.done, r.rule)).some((t) => t.v === '4.6x') && !paint({ ...s, low: false, times: '' }, layout(r.done, r.rule)).some((t) => /over calm/.test(t.v)), 'a coin far below pumpswap\u2019s fee: the image names the ratio between the two lines, unless the water runs through there');
  }
  const { r, s } = seen[0], range = { ...s, ranged: true, big: '1,519 to 1,770', of: 'of 2,000 trades', calm: '0.0976 to 0.0989%', calmLow: 900, pump: '0.05 to 0.75%', top: '0.0653%', paid: false };
  ok(clean(paint(range, layout(r.done, r.rule))) && paint(range, layout(r.done, r.rule)).some((t) => t.v === range.of) && clean(paint(s, layout(r.done, r.rule), ['what would calm', 'have charged?'])), 'the longest numbers fit, and so does the page\'s own card');
}

// ---- the page
{
  const h = read('web/replay.html'), main = h.slice(h.indexOf('<main'), h.indexOf('</main>')), src = read('web-src/coin-page.mjs') + read('web-src/coin-box.mjs'), pl = read('web-src/shadow-player.mjs');
  const ids = new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]));
  ok([...h.matchAll(/\sid="([^"]+)"/g)].length === ids.size, 'every id on the page is there once');
  const used = [...src.matchAll(/\bq\('([\w-]+)'\)|\bput\('([\w-]+)'/g)].map((x) => `rp-${x[1] || x[2]}`).concat([...(src + pl).matchAll(/\$\('([\w-]+)'\)/g)].map((x) => x[1]));
  ok(used.length > 30 && used.every((i) => ids.has(i)), `the script finds every part it asks for${used.filter((i) => !ids.has(i)).join(' ')}`);
  ok(!/ style=|<script(?! type="module" src="\/assets\/page\.js")|\son[a-z]+=/.test(h) && !/innerHTML|insertAdjacentHTML|outerHTML/.test(src + pl + read('web-src/coin-words.mjs')), 'no inline style or script, and nothing is ever set as markup');
  ok(/a what-if, not income/.test(main) && /this is a what-if\./.test(main) && /traders would act differently/.test(main) && /nobody paid these fees to calm/.test(main) && !/cheaper|\bsav(e|ed|ings) (you|sol|money)|you (could|would) have (earned|made)/i.test(main), 'the page says it is a what-if and never income');
  ok(/id="rp-verdict">replaying…</.test(h) && /class="[^"]*\bwait\b[^"]*" id="rp-res"/.test(h) && /id="rp-link" disabled/.test(h) && /id="rp-image" disabled/.test(h), 'before a coin is read the page gives no verdict and shares nothing');
  ok(/started when calm's pool opened/.test(main) && !/first slot|16 settings/.test(main) && /some steps inside a longer route/.test(main), 'the clock and the route steps are explained as they are');
  const words = main.replace(/<[^>]+>/g, ' ').replace('5jC1…pump', '');
  ok(!/[A-Z]/.test(words), 'lowercase, the house voice');
  ok(/<label for="rp-input">/.test(h) && /aria-describedby="rp-msg"/.test(h) && /id="rp-msg" role="status"/.test(h) && /id="rp-live" role="status"/.test(h) && /<button[^>]+id="rp-go" type="submit"/.test(h), 'the box is labelled, and its answer and the result are announced');
  const meta = (p) => new RegExp(`(?:property|name)="${p}" content="([^"]+)"`).exec(h)?.[1], desc = meta('description');
  const png = existsSync(file('web/assets/replay-og.png')) ? readFileSync(file('web/assets/replay-og.png')) : Buffer.alloc(24);
  ok(desc && meta('og:description') === desc && meta('twitter:description') === desc && meta('og:url') === 'https://calmpool.fun/replay' && meta('og:image') === 'https://calmpool.fun/assets/replay-og.png' && png.readUInt32BE(16) === CARD.width && png.readUInt32BE(20) === CARD.height && meta('og:image:width') === '1200' && meta('og:image:height') === '675', 'title, description and social image, at the size they say');
  ok(['web/trade.html', 'web/index.html'].every((p) => { const t = read(p), i = t.indexOf(p.includes('trade') ? 'id="shadow"' : 'id="shadow-t"'); return t.slice(i, i + 4000).includes('<a class="more') && /href="\/replay">replay another coin/.test(t.slice(i, i + 4000)); }), 'the trade panel and the home teaser lead here');
}
console.log(`fee replay page: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
