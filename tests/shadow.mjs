// the shadow fee (web-src/shadow.mjs): calm's rule replayed over real $calm trades on PumpSwap
// (tests/fixtures/shadow-tape.json, 285 mainnet trades as /api/gt/pump gives them). The tape's reserves and
// order against what the trades really got, the replay against web-src/replay.mjs trade for trade, the warm-up,
// what "lower" means, the summary, the trigger, the shipped rules, and the share link.
import { readFileSync } from 'node:fs';
import { createReplay } from '../web-src/replay.mjs';
import { SHIPPED, WARMUP, MIN_TRADES, rulesOf, warmupSlots, readTape, replay, summarize, triggerOf, feeAt, readLink, linkOf, signalMove, oldTape } from '../web-src/shadow.mjs';
import { layout, feeText, solText } from '../web-src/shadow-river.mjs';
import { decode, encode, fromHex, swap } from '../client/math.mjs';
import { SEEDS } from '../client/v1.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const { tape } = read('./fixtures/shadow-tape.json');
const trades = readTape(tape), rules = rulesOf(), warm = warmupSlots(rules);

// the shipped rules are the ones that went on chain
for (const [v, hex] of Object.entries(SHIPPED)) ok(read(`../site/data/gens/Gen${String(v - 1).padStart(4, '0')}.json`).genome === hex && decode(fromHex(hex)), `v${v}: the rule on chain`);
ok(SHIPPED[1] === SEEDS.mainnet.hex, 'v1 is the launch rule');
ok(rules.length === 4 && rules.filter((r) => r.live).length === 1 && rules.at(-1).live, 'with no pool read, the newest shipped version is the live one');
{
  const five = { ...decode(fromHex(SHIPPED[4])), feeMin: 700 }, r = rulesOf({ version: 5, rule: five });
  ok(r.length === 5 && r[4].v === 5 && r[4].live && r[4].hex === Buffer.from(encode(five)).toString('hex') && !r[3].live, 'a version newer than this build comes from the pool');
  ok(rulesOf({ version: 3, rule: decode(fromHex(SHIPPED[3])) }).find((x) => x.live).v === 3, 'the pool says which version is live');
  ok(!rulesOf().some((x) => x.known) && rulesOf({ version: 3, rule: decode(fromHex(SHIPPED[3])) }).find((x) => x.known).v === 3, 'a version is called live only once the pool has said so');
  ok(oldTape({ stale: false }, 5) === '' && /last good copy, 2\.0h old\. $/.test(oldTape({ stale: true, staleSec: 7200 }, 5)), 'an old tape says so, with its age');
  ok(rulesOf({ version: 5, rule: null }).length === 4 && rulesOf(null).length === 4, 'no rule from the pool: the shipped ones');
}

// the tape: every trade is priced on the reserves it carries, and each leaves the reserves the next one meets
ok(trades.length === 285, 'the tape reads whole');
ok(trades.every((x) => { const net = x.sell ? x.sol : x.sol - x.pumpFee, want = x.sell ? (x.quote * x.coin) / (x.base + x.coin) : (x.base * net) / (x.quote + net), got = x.sell ? x.sol : x.coin; return Math.abs(want / got - 1) < 1e-5; }), 'the reserves give every real trade its real output');
ok(trades.every((x, i) => !i || x.base === trades[i - 1].base + (trades[i - 1].sell ? trades[i - 1].coin : -trades[i - 1].coin)), 'chain order: each trade meets the coin reserve the one before it left');
{
  const f = tape.fields, r = tape.rows[0], bad = (k, v) => { const c = [...r]; c[f.indexOf(k)] = v; return c; };
  ok(readTape({ fields: f, rows: [bad('sig', 'x'), bad('sig', '<img src=x onerror=1>'.padEnd(70, 'A')), bad('sol', 0), bad('base', '1'), bad('quote', -4), bad('slot', 1.5), bad('fee', 1e15), null, 7] }).length === 0, 'rows that are not trades are left out');
  ok(readTape(undefined) === null && readTape({ fields: ['t'], rows: [] }) === null && readTape({ fields: f, rows: [] }).length === 0, 'no tape is not an empty tape');
  ok(readTape({ fields: f, rows: [...tape.rows].reverse() }).every((x, i) => x.sig === trades[i].sig || x.slot === trades[i].slot), 'rows out of order are put back in slot order');
}

// against web-src/replay.mjs: hand this replay the reserves that one's pool had, and every fee agrees
{
  const data = read('../web/data/replay.json'), other = createReplay(data, { now: Date.parse(data.window.open) + 40 * 86_400_000 });
  other.advance(Infinity);
  const rule = decode(fromHex(data.rule.hex));
  let p = { ra: BigInt(data.seed.ra), rb: BigInt(data.seed.rb), supply: BigInt(data.seed.supply), sig: { vol: 0, drift: 0, anchor: BigInt(data.seed.slot) } }, slot = data.seed.slot;
  const rows = [];
  for (const [, ds, d, amt] of data.trades) {
    slot += ds;
    const r = swap(rule, p, d === 1 ? 'a2b' : 'b2a', BigInt(amt), 0n, BigInt(slot));
    if (!r) continue;
    const sell = d === 1, out = Number(r.out);
    rows.push({ t: 1, slot, sig: 'x', sell, sol: sell ? out : amt, coin: sell ? amt : out, base: Number(p.ra), quote: Number(p.rb), pumpFee: 0, bps: 0 });
    p = r.pool;
  }
  const mine = replay(rows, rule, { sig: { vol: 0, drift: 0, anchor: BigInt(data.seed.slot) } }), theirs = other.trades;
  ok(theirs.length > 1000 && mine.length === theirs.length && mine.every((x, i) => x.fee === theirs[i].fee), `the demo's replay and this one charge the same fee on all ${mine.length} of its trades`);
  ok(mine.every((x, i) => Math.abs(x.feeSol / 1e9 - theirs[i].feeSol) < 1e-8 + theirs[i].feeSol * 1e-6), 'and the same fee in sol');
}

// the memory: 1% of the pool adds 200, it halves on the clock, a buy and a sell pull drift apart
{
  const g = decode(fromHex(SHIPPED[4])), hl = g.halfLife, at = (slot, sell, share) => ({ t: 1, slot, sig: 'x', sell, sol: sell ? 1 : 100e9 * share, coin: sell ? 1e14 * share : 1, base: 1e14, quote: 100e9, pumpFee: 0, bps: 125 });
  const d = replay([at(hl * 10, false, 0.01), at(hl * 11, true, 0.02), at(hl * 40, false, 0.01)], g);
  ok(d[0].fee === 653 && d[0].before.vol === 0 && d[0].after.vol === 200 && d[0].after.drift === 200, 'a buy of 1% of the pool adds 200, after paying the quiet fee itself');
  ok(d[1].before.vol === 100 && d[1].after.vol === 500 && d[1].after.drift === -300, 'one half-life later half is left; a 2% sell adds 400 and pulls drift down');
  ok(d[2].before.vol === 0 && d[2].fee === 653, 'quiet again after 29 half-lives');
  ok(signalMove(200) === 1, 'the memory reads back as a percent of the pool');
  ok(feeAt(g, d[1], hl * 11) > feeAt(g, d[1], hl * 13) && feeAt(g, d[1], hl * 40) === 653, 'between trades the fee only relaxes, down to the quiet fee');
}

for (const r of rules) {
  const done = replay(trades, r.rule, { warm }), s = summarize(done, r.rule), on = done.filter((x) => !x.warm);
  // the warm-up does its job: what came before the tape cannot reach a counted trade
  const hot = replay(trades, r.rule, { warm, sig: { vol: 20_000, drift: -20_000, anchor: done[0].before.anchor } });
  ok(on.length > 200 && done.every((x, i) => x.warm || x.fee === hot[i].fee), `v${r.v}: a storm just before the tape changes no counted fee`);
  const later = replay(trades.slice(90), r.rule, { warm });
  ok(later.filter((x) => !x.warm).length > 50 && later.every((x, i) => x.warm || x.fee === done[i + 90].fee), `v${r.v}: a trade keeps its fee as the tape moves on`);
  // lower: more received on the same reserves, never merely a smaller percentage
  ok(done.every((x) => x.lower === x.out > (x.sell ? x.sol - x.pumpFee : x.coin)) && on.every((x) => x.fee / 1e6 >= x.pumpFee / x.sol || x.lower), `v${r.v}: a lower fee always means more received`);
  ok(on.every((x) => x.fee >= r.rule.feeMin && x.fee <= r.rule.feeMax && x.feeSol > 0), `v${r.v}: every fee is inside the rule's bounds`);
  const fees = on.map((x) => x.fee).sort((a, b) => a - b), m = fees.length;
  ok(s.n === m && s.lower === on.filter((x) => x.lower).length && s.median === (fees[(m - 1) >> 1] + fees[m >> 1]) / 2 && done[s.top].fee === fees.at(-1) && !done[s.top].warm && s.pumpBps === 125, `v${r.v}: ${s.lower} of ${s.n} lower, median ${feeText(s.median)}, highest ${feeText(done[s.top].fee)}`);
  ok(s.trigger < s.top && s.trigger >= 0 && done[s.trigger].slot <= done[s.top].slot, `v${r.v}: what set the peak off came before it (${solText(done[s.trigger].sol)} ${done[s.trigger].sell ? 'sell' : 'buy'})`);
  ok(!Object.keys(s).some((k) => /total|sum|earn|sol/i.test(k)), `v${r.v}: the summary adds up no fees`);
  // the picture: trades in order, the water at each trade's own fee just as it lands (a sell's, exactly)
  const L = layout(done, r.rule);
  ok(L.xs.length === done.length && L.xs.every((x, i) => !i || x > L.xs[i - 1]) && L.col.every((c) => c >= r.rule.feeMin * 0.999 && c <= r.rule.feeMax * 1.001), `v${r.v}: the river runs forward and never leaves the rule's bounds`);
  ok(done.every((x, i) => !i || !x.sell || L.xs[i] - L.xs[i - 1] < 12 || Math.abs(Math.log(L.col[Math.floor(L.xs[i])] / x.fee)) < 0.35), `v${r.v}: the water stands at a sell's fee as it lands`);
}
ok(warm === WARMUP * 188 && trades[0].slot + warm > trades[1].slot, 'the warm-up is 15 half-lives of the slowest rule, the same for every version');

// the trigger: one big sell among small ones
{
  const g = decode(fromHex(SHIPPED[4])), mk = (slot, share) => ({ t: 1, slot, sig: 'x', sell: true, sol: 100e9 * share, coin: 1e14 * share, base: 1e14, quote: 100e9, pumpFee: 1, bps: 125 });
  const d = replay([mk(1000, 0.002), mk(1010, 0.06), mk(1014, 0.003), mk(1018, 0.004), mk(1022, 0.002)], g);
  ok(triggerOf(d, 4, g.halfLife) === 1 && triggerOf(d, 0, g.halfLife) === -1, 'the biggest push still in the memory is what set a fee off');
}
// too few trades: said, not summed up
{
  const s = summarize(replay(trades.slice(0, 40), rules[3].rule, { warm }), rules[3].rule), none = summarize([], rules[3].rule);
  ok(s.enough === s.n >= MIN_TRADES && !summarize(replay(trades.slice(0, 20), rules[3].rule, { warm }), rules[3].rule).enough && !none.enough && none.top === -1 && none.median === null, `under ${MIN_TRADES} counted trades the summary says there are too few`);
  ok(replay([], rules[3].rule).length === 0, 'an empty tape replays to nothing');
}

// the share link: one signature and a version, nothing else
{
  const sig = trades[0].sig, l = readLink(linkOf(sig, 2));
  ok(l.sig === sig && l.v === 2 && readLink(`#shadow=${sig}`).v === null, 'a link opens one trade under one version');
  const bad = ['', '#shadow', '#shadow=', `#shadow=${sig}.v0`, `#shadow=${sig}.v1000`, `#shadow=${sig}.v2x`, `#shadow=${sig}&x=1`, `#shadow=${sig}<b>`, `x#shadow=${sig}`, `#shadow=${'0'.repeat(80)}`, `#shadow=${'a'.repeat(63)}`, `#shadow=${'a'.repeat(89)}`, `#shadow=${sig}\n`, null, undefined];
  ok(bad.every((h) => readLink(h) === null), 'anything else is not a link');
}

// the pages carry it, with the one line that says what it is
{
  const t = readFileSync(new URL('../web/trade.html', import.meta.url), 'utf8'), h = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const sec = t.slice(t.indexOf('id="shadow"'), t.indexOf('</section>', t.indexOf('id="shadow"')));
  ok(/this is a what-if\./.test(sec) && /traders would act differently/.test(sec) && /different depth/.test(sec) && !/earn(ed|ings)|saved you/.test(sec), 'trade: the panel says it is a what-if, and claims no income');
  ok(t.indexOf('data-chart') < t.indexOf('id="shadow"'), 'trade: the panel sits below the chart');
  ok(/href="\/trade#shadow"/.test(h) && /a what-if:/.test(h.slice(h.indexOf('id="shadow-t"'))), 'home: the teaser links to the panel and says the same');
  for (const [n, s] of [['trade', sec], ['home', h.slice(h.indexOf('id="shadow-t"'), h.indexOf('</article>', h.indexOf('id="shadow-t"')))]]) ok(!/ style=|<script|\son[a-z]+=/.test(s), `${n}: no inline style or script`);
}
console.log(`shadow: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
