// The demo replay (web/data/replay.json through web-src/replay.mjs): it runs calm's launch rule, starts at
// the real pool's reserves, is the same for every visitor, and its stats add up from its trades.
//   node tests/replay.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReplay, PANIC_PPM } from '../web-src/replay.mjs';
import { swap, decode, fromHex } from '../client/math.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(process.env.REPLAY_FILE || join(ROOT, 'web', 'data', 'replay.json'), 'utf8'));
const COMMIT = JSON.parse(readFileSync(join(ROOT, 'launch', 'commitment.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`FAIL ${m}`); } };

ok(data.rule.hex === COMMIT.rule.hex, 'the replay runs the launch rule');
const sym = data.coin.symbol, dates = data.label.match(/\(Raydium, (.+) UTC\)/)?.[1];
ok(dates && data.label === `replay: real $${sym} trades (Raydium, ${dates} UTC) run through calm's fee rule. not affiliated with $${sym}. not calm's own market.`, 'label as agreed');
ok(data.real.solUsd > 0, 'sol price comes from the data');
ok(data.trades.every((r) => r.length === 6 && Number.isSafeInteger(r[3]) && r[3] > 0 && r[0] >= 0 && r[1] >= 0), 'trade rows well formed, in time order');

const open = Date.parse(data.window.open);
const a = createReplay(data, { now: open }), b = createReplay(data, { now: open + 5 * 3600_000 });
ok(a.trades.length > 1000, `history has trades (${a.trades.length})`);
ok(a.trades.length === b.trades.length && a.trades.every((t, i) => t.fee === b.trades[i].fee && t.feeSol === b.trades[i].feeSol), 'every visitor sees the same history');
ok(a.trades.at(-1).realT <= open && a.trades[0].realT >= open - 86_400_000 - 60_000, 'history is the 24h before open');

// the first trade, by hand, from the real reserves
const r0 = data.trades[0];
const g = decode(fromHex(data.rule.hex));
const pool = { ra: BigInt(data.seed.ra), rb: BigInt(data.seed.rb), supply: 0n, sig: { vol: 0, drift: 0, anchor: BigInt(data.seed.slot) } };
const s0 = swap(g, pool, r0[2] === 1 ? 'a2b' : 'b2a', BigInt(r0[3]), 0n, BigInt(data.seed.slot + r0[1]));
ok(s0 && s0.fee === a.trades[0].fee, 'first trade matches the pool math by hand');

ok(a.trades.every((t) => t.panic === (t.fee >= PANIC_PPM)), 'panic flag is the 1% line');
ok(a.trades.every((t) => Math.abs(t.realFeeSol - t.sol * 0.0025) < 1e-9), 'real fee is Raydium CPMM 0.25% of the amount in');
const top = a.trades.filter((t) => t.panic).sort((x, y) => y.feeSol - x.feeSol).slice(0, 50);
ok(top.every((t) => t.realSig), 'the panic trades that paid most carry their real signature');

// stats add up from the trades on the page's clock
const realNow = Date.now;
Date.now = () => open; // the page's clock at open, with now = open there is no shift
const st = a.stats();
Date.now = realNow;
const sum = (f) => a.trades.filter((t) => t.t >= open - 86_400_000).reduce((x, t) => x + f(t), 0);
ok(Math.abs(st.fees - sum((t) => t.feeSol)) < 1e-6 && Math.abs(st.realFees - sum((t) => t.realFeeSol)) < 1e-6, 'stats sum the trades');
ok(st.panicFees > 0 && st.panics > 0, 'the window has panic fees');

// live trades arrive after open
const later = a.advance(open + 3600_000);
ok(later.length > 0 && later.every((t) => t.t > open), `trades arrive after open (${later.length} in the first hour)`);

console.log(`replay: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
