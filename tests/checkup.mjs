// "check any coin" on the home page, offline: its three cards say what /replay and /sandwich say of the same answer, to
// the letter, for three real coins; the split of the fee is what the trades' own reserves give; the section is plain
// html that names no coin's address and loads nothing until it is used; and odd coins and odd numbers are safe in it.
// In a browser: tests/checkup-page.mjs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCheckup, replayCard, windowOf, FEW } from '../web-src/checkup-words.mjs';
import { replayCoin, EXAMPLES } from '../web-src/coin-replay.mjs';
import { sayReplay } from '../web-src/coin-words.mjs';
import { readPool, pumpVenue, calmVenue, after } from '../web-src/sandwich.mjs';
import { checkBuy, sayCheck, adviceFor, sayFee, ASK } from '../web-src/sandwich-words.mjs';
import { feeText } from '../web-src/shadow-river.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (p) => readFileSync(join(ROOT, p), 'utf8');
const v0 = () => readCheckup(TAPES.calm, TAPES.calm.mint);
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const TAPES = JSON.parse(read('tests/fixtures/sandwich-tapes.json')), COINS = ['calm', 'p27', 'usff'].map((k) => TAPES[k]);

// ---- the numbers are the tools' own
for (const b of COINS) {
  const v = readCheckup(b, b.mint), [one, two, three] = v.cards, s = sayReplay(replayCoin(b), b), view = readPool(b), pump = pumpVenue(view.rates);
  ok(one.big === s.big && one.of === s.of && one.line === `${s.verdict}.` && one.rest === s.rest && one.cap.endsWith(s.calm) && one.aria.includes(s.pump) && one.href === `/replay/${b.mint}`, `${v.label}: "${one.big} ${one.of} ${one.line} ${one.rest}", as /replay says it`);
  const full = sayCheck(checkBuy({ pump, calm: calmVenue(view.rule), pool: view.pool }, ASK.buy, ASK.limit), { body: b, view, advice: adviceFor(pump, view.pool, ASK.buy), drift: [] });
  ok(two.big === full.big && two.line === full.verdict && two.rest === full.less && two.href === `/sandwich/${b.mint}` && ASK.buy === 1_000_000_000n && ASK.limit === 1000, `${v.label}: "${two.big} ${two.line} ${two.rest}", as /sandwich says it of 1 sol at 10%`);
  // the pool's part, straight from the tape: what is left in the pool after a trade, over what the trade was charged
  const t = view.trades, kept = t.slice(0, -1).filter((x, i) => !x.hop && x.bps === view.bps && x.sol > 1e7 && ['base', 'quote'].every((k) => String(after(x, view.rates)[k]) === String(t[i + 1][k]))).length, all = t.slice(0, -1).filter((x) => !x.hop && x.bps === view.bps && x.sol > 1e7).length;
  const share = view.rates.lp / view.bps;
  ok(view.rates.read && kept / all > 0.9 && Math.abs(parseFloat(three.big) - share * 100) < 0.06 && three.aria.includes(feeText(view.bps * 100)) && three.rest.includes(feeText(view.rates.lp * 100)) && three.rest.includes(feeText((view.bps - view.rates.lp) * 100)), `${v.label}: "${three.big} ${three.line}": with that part the reserves of ${kept} of ${all} trades link up to the next`);
}
ok(readCheckup(TAPES.calm, TAPES.calm.mint).cards[0].rest.includes('would have paid a higher one'), 'the trades calm\u2019s rule would have charged more are counted out loud');

// ---- a share of one fee is not a share of another: which pool keeps more of a trade is said, both ways
{
  const facts = COINS.map((b) => { const v = readCheckup(b, b.mint), on = v.r.done.filter((x) => !x.warm), part = v.view.rates.lp * 100; return { v, part, under: on.filter((x) => x.fee < part).length * 2 > on.length }; });
  ok(facts.every(({ v, part, under }) => v.fee.less === under && v.fee.less === (v.r.sum.median < part) && v.cards[2].rest.startsWith(`that is ${feeText(part)} of each trade, and `) && /but that is less on these trades/.test(v.cards[2].rest) === under && v.cards[2].rest.includes(`a median of ${v.say.calm}`)), `the pool\u2019s part is given as a part of the trade, and where calm\u2019s whole fee is less than it the card says so (${facts.map(({ v }) => `${v.label}: ${v.fee.less}`).join(', ')})`);
  ok(facts.some((x) => x.under) && facts.some((x) => !x.under), 'the three coins have both cases');
  const { v } = facts[0], at = (calmLow, calmPpm) => sayFee({ ...v.view, rates: { ...v.view.rates, lp: 20 } }, { ...v.say, calmLow, calmPpm, calm: '0.1 to 0.3%', swings: true });
  ok(at(1000, 3000).less === false && /whole fee, less or more than that: a median of 0\.1 to 0\.3%, by the clock\.$/.test(at(1000, 3000).rest) && at(1000, 1900).less && /whole fee, which can be smaller\.$/.test(sayFee(v.view).rest) && sayFee(v.view).less === null, 'a median that moves with the clock is held against it at both ends; without one the card says it can be smaller');
}

// ---- what the big number is true of, and when
{
  const now = (TAPES.calm.tape.rows.at(-1)[0] + 5) * 1000, v = readCheckup(TAPES.calm, TAPES.calm.mint);
  ok(/^if your app fixes the coins, you would pay 10% more: /.test(v.cards[1].rest), 'the loss is given with the kind of buy it is true of');
  ok(windowOf(v, now) === `${v.say.window}, the latest 5s ago` && /, the latest 30\.0 days ago$/.test(windowOf(v, now + 30 * 86_400_000)) && /^read .*, last trade 5s ago$/.test(windowOf({ ...v, say: null }, now)), 'how old the newest trade is stands beside the count, and on its own when there is no count');
}

// ---- trades that did not all pay one rate
{
  const f = TAPES.calm.tape.fields, [B, F, H] = ['bps', 'fee', 'hop'].map((k) => f.indexOf(k)), turn = (pick) => ({ ...TAPES.calm, tape: { fields: f, rows: TAPES.calm.tape.rows.map((r, i) => pick([...r], i)) } });
  const steps = readCheckup(turn((r, i) => { if (i % 4 === 1) { r[F] = Math.round((r[F] * 5) / r[B]); r[B] = 5; r[H] = 1; } else if (i % 40 === 2) { r[F] = 0; r[B] = 0; } return r; }), TAPES.calm.mint), one = steps.cards[0];
  ok(steps.r.legs > 50 && steps.r.free > 3 && one.rest.startsWith(steps.say.rest) && one.rest.includes(`${steps.r.legs} route steps paid 0.05%.`) && one.rest.includes(`${steps.r.free} paid pumpswap nothing.`) && / to /.test(steps.say.rates), `route steps and free trades are counted out loud: "${one.rest}"`);
  ok(!/smallest first/.test(one.aria) && /those that would have paid less first/.test(one.aria), 'the drawing is described in the order it is drawn');
  const step = readCheckup(turn((r, i) => { if (i < 150) { r[F] = Math.round((r[F] * 30) / r[B]); r[B] = 30; } return r; }), TAPES.calm.mint);
  ok(/^at the 1\.25% it charges now, that is 0\.02% of each trade/.test(step.cards[2].rest) && !/charges now/.test(v0().cards[2].rest), 'a coin whose rate changed: the split is said to be the newest rate\u2019s');
  const c = replayCard({ ...v0().say, calm: '2.33 to 2.88%', swings: true }, TAPES.calm.mint);
  ok(c.cap === 'calm\u2019s median: 2.33 to 2.88%, by the clock' && /by the clock/.test(c.aria) && !/clock/.test(v0().cards[0].cap), 'a median that is two numbers says why');
}

// ---- what is not shown is not said
{
  const v = readPool(TAPES.calm), none = sayFee({ ...v, rates: { ...v.rates, read: false } }), all = sayFee({ rates: { lp: 30, read: true }, bps: 30 }), zero = sayFee({ rates: { lp: 0, read: true }, bps: 30 });
  ok(none === null && sayFee({ ...v, bps: 0 }) === null, 'a split the trades do not show gives no number');
  ok(all.share === 1 && !/protocol/.test(all.rest) && zero.share === 0 && /0\.3% goes to the protocol/.test(zero.rest), 'all of it, and none of it, are said as they are');
  const words = COINS.map((b) => readCheckup(b, b.mint).cards[2]).map((c) => c.rest + c.line + c.cap + c.aria).join(' ');
  ok(!/creator (gets|takes|fee is)|protocol (gets|takes)/.test(words) && (words.match(/the protocol and the coin\u2019s creator fee/g) || []).length === 3, 'how the rest is shared between the protocol and the creator is never put in a number');
  // one half without the other
  const b = TAPES.p27, few = { ...b, tape: { ...b.tape, rows: b.tape.rows.slice(-12) } }, w = readCheckup(few, b.mint);
  ok(!w || w.error === FEW || w.cards.filter((c) => c.none).every((c) => !c.big && !c.share && c.line), 'too few trades: a card without an answer has words and no number');
  ok([{ state: 'ok' }, { ...b, tape: null }, { ...b, rule: null }].every((x) => { const r = readCheckup(x, b.mint); return r === null || r.error; }), 'half an answer gives no cards');
}

// ---- hostile names
{
  const evil = [['<img src=x onerror=alert(1)>', '"><script>'], ['\u202egpj.exe', 'a\u202eb'], ['W'.repeat(4000), 'W'.repeat(400)], [{ a: 1 }, 7], ['\u200b\u2060', '   '], ['z\u0351\u036b\u0343\u036a', '\ud83d']];
  ok(evil.every(([name, symbol]) => { const v = readCheckup({ ...TAPES.calm, name, symbol }, TAPES.calm.mint); return v.label && v.label.length <= 41 && v.name.length <= 41 && !/[\u202e\u200b]/.test(v.label + v.name + v.cards.map((c) => c.rest).join('')); }), 'names are cleaned and cut before they are shown');
  const src = read('web-src/checkup.mjs') + read('web-src/checkup-start.mjs') + read('web-src/checkup-words.mjs');
  ok(!/innerHTML|insertAdjacentHTML|outerHTML|eval\(/.test(src) && !/fetch\(|XMLHttp|wallet-|signTransaction/.test(src), 'and only ever set as text; the one request is the paste box\u2019s');
}

// ---- the page as it is served
{
  const h = read('web/index.html'), sec = h.slice(h.indexOf('<section class="sec ck"'), h.indexOf('</section>', h.indexOf('<section class="sec ck"'))), ids = [...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  ok(h.indexOf('id="market"') < h.indexOf('id="check"') && h.indexOf('id="check"') < h.indexOf('id="liquidity"') && /id="check" data-depth="check any coin"/.test(h) && new Set(ids).size === ids.length, 'the section stands after the market and before earn, in the page\u2019s own list, and no id is there twice');
  const src = read('web-src/checkup.mjs') + read('web-src/coin-box.mjs') + read('web-src/checkup-start.mjs');
  const used = [...src.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]).concat([...read('web-src/coin-box.mjs').matchAll(/\bq\('([\w-]+)'\)/g)].map((m) => `rp-${m[1]}`), ['ck-1', 'ck-2', 'ck-3']);
  ok(used.length > 20 && used.every((i) => ids.includes(i)) && ['big', 'of', 'line', 'rest', 'cap', 'go'].every((k) => sec.split(`data-k="${k}"`).length === 4), `the script finds every part it asks for ${used.filter((i) => !ids.includes(i)).join(' ')}`);
  const chips = [...sec.matchAll(/<button type="button" class="chip">([^<]+)</g)].map((m) => m[1]);
  ok(chips.join() === ['$calm', ...EXAMPLES.map(([t]) => t)].join() && !/[1-9A-HJ-NP-Za-km-z]{32,}/.test(sec), 'its chips are the box\u2019s own examples, in order, and it holds no coin\u2019s address');
  const words = sec.replace(/<[^>]+>/g, ' ').replace(/\$(P27|USFF)/g, '');
  ok(!/[A-Z]/.test(words) && !/\d%|\d sol/.test(words.replace('1 sol buy, 10% limit', '')) && !/\bfirst (ever|in|to)\b|only (site|tool)|safe|cheaper|profit/i.test(words) && /a what-if, not income/.test(words) && /1 sol buy, 10% limit/.test(words) && /no wallet/.test(words), 'before anyone asks it shows no number but the two it checks with, in the house voice');
  ok(!/ style=|\son[a-z]+=|<script/.test(sec) && /<label class="rp-sr" for="rp-input">/.test(sec) && /id="rp-msg" role="status"/.test(sec) && (sec.match(/<canvas role="img" aria-label="" hidden>/g) || []).length === 2, 'no inline style or script; the box is labelled and its line is announced');
  ok(['/replay', '/sandwich', '/sandwich#sw-how'].every((x) => sec.includes(`data-k="go" href="${x}"`)) && /id="sw-how"/.test(read('web/sandwich.html')) && /class="h-check" href="#check"/.test(h) && /<a href="#check">check any coin<\/a>/.test(h), 'each card leads to its tool before and after, and the hero and the menu lead here');
  // light until used: neither the page's script nor anything it brings at once has the box or the maths in it
  const seen = new Set(), walk = (f) => { if (seen.has(f)) return; seen.add(f); for (const m of readFileSync(f, 'utf8').matchAll(/(?:from|import)\s*"(\.[^"]+)"/g)) walk(join(dirname(f), m[1])); };
  walk(join(ROOT, 'web/assets/home.js'));
  const first = [...seen].map((f) => readFileSync(f, 'utf8')).join('\n'), late = readdirSync(join(ROOT, 'web/assets/chunks')).filter((f) => /^checkup-/.test(f));
  ok(seen.size > 5 && late.length === 1 && !first.includes('/api/gt/replay?mint=') && !first.includes('reading its latest trades on pumpswap') && !first.includes('a bot could take') && first.includes(late[0]) && !h.includes(late[0]), 'the box, the drawings and the maths are in files of their own, which the page asks for only when it is used');
  ok(existsSync(join(ROOT, 'web/assets/coin-box.css')) && ['replay', 'sandwich', 'index'].every((p) => read(`web/${p}.html`).includes('/assets/coin-box.css')) && !/\.rp-field input \{/.test(read('web/assets/replay.css')) && h.indexOf('/assets/checkup.css') < h.indexOf('</head>') === false, 'one style for the box on all three pages; the section\u2019s own is asked for where it stands');
  const css = read('web/assets/checkup.css'); ok(/prefers-reduced-motion/.test(css) && /100cqi \/ \(var\(--n/.test(css), 'less motion is respected, and a number is sized to its card');
}
console.log(`check any coin: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
