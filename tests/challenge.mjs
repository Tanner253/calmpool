// "Beat the AI" (/api/gt/challenge), offline:
//  1. parity: a rule scores the same here as in the loop. The loop's own scorer (engine/evolve.mjs sim:
//     the native calm-sim binary) and the API's (calm-sim in WebAssembly) print identical lines on every
//     split, for the live rules and random ones, on real market data (tests/fixtures/challenge-market.txt:
//     two pools' last 24 hours from a mainnet cycle); and a rule the API reads from fields encodes to the
//     bytes the loop's own encoder gives
//  2. hostile and malformed input: hex, fields, names, bodies, methods, sizes, rate, never an IP stored
//  3. the handler end to end on a file store: setup, score, cache by genome hash, board, qualified list
//   node tests/challenge.mjs
import { build } from 'esbuild';
import { readFileSync, mkdtempSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sim as loopSim } from '../engine/evolve.mjs';
import * as G from '../engine/genome.mjs';
import { parseRule, cleanName, feePoints, scorer, scoreRule, RuleError } from '../web-src/challenge-core.mjs';
import { decode, fromHex, encode, toHex, feeOf } from '../client/math.mjs';
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { b58encode, b58decode, bountyMessage, verifySig, wallet32 } from '../web-src/bounty-core.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MARKET = join(ROOT, 'tests', 'fixtures', 'challenge-market.txt');
const TEXT = readFileSync(MARKET, 'utf8');
const SPM = 278; // the clock mainnet's cycle measured
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };
const throwsCode = (f, code, m) => { try { f(); ok(false, `${m}: no error`); } catch (e) { ok(e instanceof RuleError && e.code === code, `${m}: ${e.code || e.message}`); } };

const V3 = '45470101ac040000ce8201008d0000000f000000e3010000b900000025160000980200002516000059050000bd5f01000b00000055000000c30200001f010000ff0e0000d50000000c15000060000000';
const V2 = JSON.parse(readFileSync(join(ROOT, 'site', 'data', 'gens', 'Gen0001.json'), 'utf8')).genome;
const r = G.rng(20261221);
const randoms = Array.from({ length: 6 }, () => G.check(G.random(r)));
const hexes = [V3, V2, ...randoms, G.hexOf(G.flat(2500))];

// wallets for the bounty tests: ed25519 keys made here, as a browser wallet's would be
const keyOf = () => { const { publicKey, privateKey } = generateKeyPairSync('ed25519'); return { priv: privateKey, w: b58encode(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')) }; };
const ALICE = keyOf(), BOB = keyOf(), BOUNTY_W = keyOf().w;
const HOLD = new Map([[ALICE.w, 250000], [BOB.w, 999]]);
// the chain, stubbed: the API's balance reads (getTokenAccountsByOwner, getBalance)
globalThis.fetch = async (_url, opt) => {
  const { method, params } = JSON.parse(opt.body);
  const result = method === 'getTokenAccountsByOwner'
    ? { value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: String((HOLD.get(params[0]) ?? 0) * 1e6), decimals: 6 } } } } } }] }
    : method === 'getBalance' ? { value: 1.5e9 } : null;
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
};
{
  const k = keyOf(), msg = bountyMessage({ round: 'r', hash: 'h', wallet: k.w, at: 't' });
  const sig = b58encode(cryptoSign(null, Buffer.from(msg), k.priv));
  ok(verifySig(k.w, msg, sig) && !verifySig(k.w, msg + ' ', sig) && !verifySig(ALICE.w, msg, sig) && !verifySig(k.w, msg, sig.slice(1)), 'signature: ed25519 over the exact text, with the wallet as the key');
  const z = new Uint8Array([0, 0, 1, 2, 255]);
  ok(Buffer.from(b58decode(b58encode(z))).equals(Buffer.from(z)) && wallet32(ALICE.w)?.length === 32 && wallet32('So11111111111111111111111111111111111111112')?.length === 32 && !wallet32('abc') && !wallet32('0OIl'.repeat(11)), 'base58: round trip with leading zeros; 32-byte addresses only');
  ok(msg === `calm: beat the ai bounty\nround: r\nrule: h\nwallet: ${k.w}\nat: t`, 'signature: the message text');
}

// ---- 1. parity with the loop
const wasm = await scorer(readFileSync(join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm')));
for (const split of ['train', 'test', 'all']) {
  const native = loopSim('score', MARKET, split, hexes, SPM);
  const web = wasm.score(split, SPM, hexes, TEXT);
  ok(JSON.stringify(native) === JSON.stringify(web), `parity: ${split} split, ${hexes.length} rules, loop's native calm-sim = WebAssembly, line for line`);
}
{
  const ds = { slotsPerMin: SPM, trainSplit: 'train', train: TEXT, test: TEXT };
  const s = scoreRule(wasm, ds, V3);
  ok(s.train === loopSim('score', MARKET, 'train', [V3], SPM)[0].score && s.heldOut === loopSim('score', MARKET, 'test', [V3], SPM)[0].score, `parity: train and held-out of v3 as the loop's gate scores them (${s.train}, ${s.heldOut})`);
  ok(s.heldOutHours === 6 && s.trainHours === 18, `parity: the held-out quarter of each pool (${s.heldOutHours} h held out, ${s.trainHours} h training)`);
}
for (const h of [V3, V2, ...randoms]) {
  const g = decode(fromHex(h));
  ok(parseRule(JSON.parse(JSON.stringify(g))).hex === G.hexOf(g) && G.hexOf(g) === h, `encoding: fields of ${h.slice(0, 12)}… encode to the loop's bytes`);
}

// ---- 2. hostile and malformed rules
const v3 = decode(fromHex(V3));
const withF = (patch) => ({ ...JSON.parse(JSON.stringify(v3)), ...patch });
ok(parseRule(V3).hex === V3 && parseRule(V3.toUpperCase()).hex === V3 && parseRule(` ${V3}\n`).hex === V3, 'hex: accepted in any case, trimmed');
throwsCode(() => parseRule(V3.slice(2)), 'bad_rule', 'hex: too short');
throwsCode(() => parseRule(V3 + '00'), 'bad_rule', 'hex: too long');
throwsCode(() => parseRule(V3.slice(0, 158) + 'zz'), 'bad_rule', 'hex: not hex');
throwsCode(() => parseRule('ff' + V3.slice(2)), 'bad_rule', 'hex: wrong header');
{
  const b = fromHex(V3); new DataView(b.buffer).setUint32(8, 200000, true); // feeMax over the cap
  throwsCode(() => parseRule(toHex(b)), 'bad_rule', 'hex: a fee over 10% is not a valid rule');
  const g = JSON.parse(JSON.stringify(v3)); g.vol[3].y = g.vol[0].y - 1; g.vol[0].y = Math.max(g.vol[0].y, 0);
  const nm = toHex(encode({ ...g, vol: g.vol.map((p, i) => ({ ...p, y: [5000, 4000, 3000, 2000][i] })) }));
  throwsCode(() => parseRule(nm), 'bad_rule', 'hex: a falling volatility curve');
}
for (const [v, m] of [[null, 'null'], [42, 'a number'], [true, 'a boolean'], [[V3], 'an array'], [{}, 'an empty object'], ['', 'an empty string']]) throwsCode(() => parseRule(v), 'bad_rule', `rule: ${m}`);
throwsCode(() => parseRule(JSON.parse(`{"__proto__":{"x":1},${JSON.stringify(v3).slice(1)}`)), 'bad_rule', 'fields: __proto__');
throwsCode(() => parseRule(withF({ constructor: 1 })), 'bad_rule', 'fields: an unknown key (constructor)');
throwsCode(() => parseRule(withF({ extra: '<script>' })), 'bad_rule', 'fields: an unknown key');
{ const g = withF({}); delete g.halfLife; throwsCode(() => parseRule(g), 'bad_rule', 'fields: a missing key'); }
for (const [k, v, m] of [['feeMin', 100.5, 'a fraction'], ['feeMin', '1000', 'a string'], ['feeMax', 1e300, 'a huge number'], ['rebate', null, 'null'], ['halfLife', [], 'an array'], ['feeMin', { valueOf: 5 }, 'an object']]) throwsCode(() => parseRule(withF({ [k]: v })), 'bad_rule', `fields: ${k} as ${m}`);
throwsCode(() => parseRule(withF({ vol: v3.vol.slice(0, 3) })), 'bad_rule', 'fields: 3 curve points');
throwsCode(() => parseRule(withF({ vol: [...v3.vol, v3.vol[3]] })), 'bad_rule', 'fields: 5 curve points');
throwsCode(() => parseRule(withF({ vol: 'x' })), 'bad_rule', 'fields: a curve as a string');
throwsCode(() => parseRule(withF({ vol: v3.vol.map((p, i) => (i ? p : { ...p, z: 1 })) })), 'bad_rule', 'fields: a point with an extra key');
throwsCode(() => parseRule(withF({ vol: v3.vol.map((p, i) => (i ? p : [p.x, p.y])) })), 'bad_rule', 'fields: a point as an array');
throwsCode(() => parseRule(withF({ drift: v3.drift.map((p) => ({ x: 5, y: p.y })) })), 'bad_rule', 'fields: four equal x values');
{
  const a = parseRule(withF({ feeMax: 250000, vol: v3.vol.map((p, i) => ({ ...p, y: i === 3 ? 999999 : p.y })) }));
  ok(a.genome.feeMax === 100000 && a.genome.vol[3].y === 100000 && a.adjustments.some((s) => /feeMax clamped to 100000/.test(s)), 'clamp: fees over the program\'s 10% cap come down to 10%');
  ok(decode(fromHex(a.hex)) !== null && [0, 200, 1000, 5000, 1e6].every((v) => feeOf(a.genome, v, 0, 'a2b') <= 100000), 'clamp: the result is a valid rule, every fee at most 10%');
  const b = parseRule(withF({ feeMin: -5, halfLife: 1, rebate: 400 }));
  ok(b.genome.feeMin === 100 && b.genome.halfLife === 10 && b.genome.rebate === 100 && b.adjustments.length === 3, 'clamp: floors and the rebate cap');
  const c = parseRule(withF({ feeMin: v3.feeMax, feeMax: v3.feeMin }));
  ok(c.genome.feeMin === v3.feeMin && c.adjustments.includes('feeMin and feeMax swapped'), 'clamp: feeMin above feeMax is swapped');
  const d = parseRule(withF({ vol: [...v3.vol].reverse() }));
  ok(d.hex === V3 && d.adjustments.includes('vol points sorted by x'), 'clamp: points out of order are sorted');
  const e = parseRule(withF({ vol: v3.vol.map((p, i) => ({ ...p, y: [900, 800, 700, 600][i] })) }));
  ok(e.genome.vol.every((p) => p.y === 900) && e.adjustments.some((s) => /raised/.test(s)), 'clamp: a falling volatility curve is held flat');
  ok(parseRule(withF({})).adjustments.length === 0, 'clamp: a rule in range is untouched');
}
ok(JSON.stringify(feePoints(v3).map((f) => f.at)) === '["calm","vol 200","vol 1000","vol 5000"]' && feePoints(v3).every((f) => f.ppm === feeOf(v3, f.vol, 0, 'a2b')), 'fees: calm and vol 200/1000/5000, the program\'s fee');

// names
ok(cleanName(undefined) === null && cleanName('') === null && cleanName('   ') === null, 'name: none');
ok(cleanName('<script>alert(1)</script>') === 'scriptalert1script', 'name: markup stripped');
ok(cleanName('ｃａｌｍ　ｆａｎ') === 'calm fan', 'name: NFKC (full-width letters and space)');
ok(cleanName('a\u202Eb\u200Bc\u0000d') === 'abcd', 'name: direction overrides, zero-width and control characters stripped');
ok(cleanName('emoji 🚀 ok') === 'emoji ok', 'name: emoji stripped, spaces collapsed');
ok(cleanName('Zoë_99.x-y') === 'Zoë_99.x-y', 'name: letters, digits, . _ - kept');
throwsCode(() => cleanName('x'.repeat(21)), 'bad_name', 'name: 21 characters');
throwsCode(() => cleanName('x'.repeat(100)), 'bad_name', 'name: a long string');
throwsCode(() => cleanName({ toString: () => 'x' }), 'bad_name', 'name: an object');
throwsCode(() => cleanName(7), 'bad_name', 'name: a number');

// ---- 3. the handler, on a file store
const dir = mkdtempSync(join(tmpdir(), 'calm-challenge-'));
process.env.CALM_TREE_DIR = dir;
delete process.env.BLOB_READ_WRITE_TOKEN;
const out = join(ROOT, 'data', 'cache', `challenge-${Date.now()}.mjs`);
mkdirSync(dirname(out), { recursive: true });
await build({ entryPoints: [join(ROOT, 'web-src', 'challenge-api.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', loader: { '.wasm': 'binary' }, external: ['@vercel/blob'] });
const { default: handler } = await import(pathToFileURL(out).href);
const { treeStore } = await import('../web-src/tree-store.mjs');
const store = treeStore();
const dsOf = (champ) => ({ id: 'testround00000001', cycle: 23, at: '2026-12-21T10:42:44.580Z', slotsPerMin: SPM, trainSplit: 'train', trainHours: 18, heldOutHours: 6, champion: champ, train: TEXT, test: TEXT });
const s3 = scoreRule(wasm, dsOf(null), V3);
const champion = { version: 3, rule: V3, train: s3.train, heldOut: s3.heldOut, fees: feePoints(v3) };
const ds = dsOf(champion);
await store.put('challenge/mainnet/datasets/testround00000001.json', ds);
const { train: _t, test: _x, ...meta } = ds;
await store.put('challenge/mainnet/current.json', meta);

let ipN = 0;
async function call({ method = 'POST', url = '/api/gt/challenge', body, ct = 'application/json', ip = `203.0.113.${++ipN}`, raw = null } = {}) {
  const chunks = raw != null ? [Buffer.from(raw)] : body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = { method, url, headers: { 'content-type': ct, 'x-forwarded-for': `${ip}, 10.0.0.1` }, async *[Symbol.asyncIterator]() { for (const c of chunks) yield c; } };
  let text = '', code = 0;
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k.toLowerCase()] = v; }, end: (b) => { text = b; } };
  Object.defineProperty(res, 'statusCode', { set: (v) => { code = v; }, get: () => code });
  await handler(req, res);
  return { code, headers, j: JSON.parse(text) };
}
{
  const g = await call({ method: 'GET' });
  ok(g.code === 200 && g.j.champion.version === 3 && g.j.champion.rule === V3 && g.j.bar === Math.round((s3.heldOut + 1) * 1e4) / 1e4 && g.j.limits.feeMax === 100000 && g.j.dataset.id === ds.id, 'GET: the round, the champion, the bar (+1), the limits');
  ok(!('train' in g.j.dataset) && JSON.stringify(g.j).length < 4000, 'GET: no market text in the answer');
}
const someRule = decode(fromHex(randoms[0]));
{
  const stale = await call({ body: { rule: someRule, round: 'last-round' } });
  ok(stale.code === 409 && stale.j.error === 'round_changed', 'POST: a stale round cannot create an unsigned record');
  const a = await call({ body: { rule: someRule, round: ds.id, name: '<b>Ann</b>' }, ip: '198.51.100.7' });
  const want = scoreRule(wasm, ds, randoms[0]);
  ok(a.code === 200 && a.j.ok && a.j.cached === false && a.j.rule.hex === randoms[0], 'POST: 200, the rule');
  ok(a.j.score.train === Math.round(want.train * 1e4) / 1e4 && a.j.score.heldOut === Math.round(want.heldOut * 1e4) / 1e4, 'POST: the scores the loop would give');
  ok(a.j.margin.needed === 1 && a.j.margin.lead === Math.round((a.j.score.heldOut - s3.heldOut) * 1e4) / 1e4 && a.j.margin.pass === (a.j.margin.lead >= 1), 'POST: lead over the champion against the +1 bar');
  ok(a.j.fees.length === 4 && a.j.board.rank === 1 && a.j.board.total === 1 && a.j.name === 'bAnnb', 'POST: fees, rank, the cleaned name');
  ok(a.headers['cache-control'] === 'no-store', 'POST: never cached at the edge');
  const b = await call({ body: { rule: randoms[0].toUpperCase(), name: 'someone else' } });
  ok(b.j.cached === true && b.j.name === 'bAnnb' && b.j.score.heldOut === a.j.score.heldOut, 'POST: the same rule again comes from its record (cache by genome hash; the first name stays)');
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
  walk(join(dir, 'challenge'));
  ok(files.every((f) => !/198\.51\.100\.7|203\.0\.113|10\.0\.0\.1/.test(readFileSync(f, 'utf8'))), 'store: no IP address anywhere in what is kept');
}
{
  const c = await call({ body: { rule: V3 } });
  ok(c.j.margin.lead === 0 && c.j.margin.pass === false, 'POST: the champion itself ties itself and does not pass');
  const brd = await call({ method: 'GET', url: '/api/gt/challenge/board' });
  ok(brd.code === 200 && brd.j.entries.length === 2 && brd.j.entries[0].heldOut >= brd.j.entries[1].heldOut && brd.j.total === 2 && brd.j.entries[0].rank === 1, 'board: entries by held-out, ranked, counted');
  ok(brd.j.entries.every((e) => /^[0-9a-f]{160}$/.test(e.rule) && !('ip' in e)), 'board: each entry carries its rule, no address');
  ok((await call({ method: 'GET', url: '/api/gt/challenge?board=1' })).j.entries.length === 2, 'board: also at ?board=1 (the rewrite)');
}
// errors
{
  const e = async (opts, code, err, m) => { const x = await call(opts); ok(x.code === code && x.j.ok === false && x.j.error === err, `${m}: ${x.code} ${x.j.error}`); return x; };
  await e({ raw: '{"rule": ' }, 400, 'bad_json', 'error: broken JSON');
  await e({ raw: '[1,2]' }, 400, 'bad_json', 'error: an array body');
  await e({ raw: '"x"' }, 400, 'bad_json', 'error: a string body');
  await e({ body: { rule: V3, admin: true } }, 400, 'bad_field', 'error: an unknown top-level field');
  await e({ body: { name: 'x' } }, 400, 'bad_rule', 'error: no rule');
  await e({ body: { rule: V3, name: 'y'.repeat(30) } }, 400, 'bad_name', 'error: a long name');
  await e({ body: { rule: V3 }, ct: 'text/plain' }, 415, 'not_json', 'error: not JSON');
  await e({ raw: JSON.stringify({ rule: V3, name: 'a'.repeat(5000) }) }, 413, 'too_large', 'error: a body over 4 KB');
  await e({ method: 'PUT' }, 405, 'method', 'error: PUT');
  await e({ method: 'DELETE', url: '/api/gt/challenge/board' }, 405, 'method', 'error: DELETE on the board');
  await e({ method: 'POST', url: '/api/gt/challenge/board', body: { rule: V3 } }, 405, 'method', 'error: POST to the board');
  let last;
  for (let i = 0; i < 7; i++) last = await call({ body: { rule: V3 }, ip: '192.0.2.50' });
  ok(last.code === 429 && last.j.error === 'rate_limited' && last.j.retryAfter > 0 && last.headers['retry-after'], 'error: the 7th score in a minute from one visitor is 429, with Retry-After');
  ok((await call({ body: { rule: V3 }, ip: '192.0.2.51' })).code === 200, '...while another visitor still scores');
}
// a rule that clears the bar joins the qualified list, marked as from the community
{
  const low = { ...champion, heldOut: -1000 };
  await store.put('challenge/mainnet/datasets/testround00000002.json', { ...dsOf(low), id: 'testround00000002' });
  const { train: _a, test: _b, ...m2 } = { ...dsOf(low), id: 'testround00000002' };
  await store.put('challenge/mainnet/bounty.json', { wallet: BOUNTY_W, minHold: 1000, winners: [] });
  await store.put('challenge/mainnet/current.json', m2);
  // the pointer is re-read once a minute: a fresh bundle reads it now
  const out2 = out.replace(/\.mjs$/, '-2.mjs');
  await build({ entryPoints: [join(ROOT, 'web-src', 'challenge-api.mjs')], outfile: out2, bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', loader: { '.wasm': 'binary' }, external: ['@vercel/blob'] });
  let { default: h2 } = await import(pathToFileURL(out2).href);
  let text = '';
  const res = { setHeader() {}, end: (b) => { text = b; } };
  await h2({ method: 'POST', url: '/api/gt/challenge', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.200' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ rule: randoms[1], name: 'q' })); } }, res);
  const j = JSON.parse(text);
  const q = await store.get('challenge/mainnet/qualified.json');
  ok(j.margin.pass === true && q?.length === 1 && q[0].rule === randoms[1] && q[0].source === 'community' && q[0].round === 'testround00000002', 'qualified: a rule over the bar is kept for the loop, marked as from the community');

  // ---- 4. the bounty: signed claims, holders, the claim token, /api/gt/bounty
  const call2 = async (body, ip, url = '/api/gt/challenge', method = 'POST') => {
    let text = '', code = 0;
    const res2 = { setHeader() {}, end: (x) => { text = x; } };
    Object.defineProperty(res2, 'statusCode', { set: (v) => { code = v; }, get: () => code });
    await h2({ method, url, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)); } }, res2);
    return { code, j: JSON.parse(text) };
  };
  const R = 'testround00000002';
  const hashOf = (h) => createHash('sha256').update(h).digest('hex').slice(0, 16);
  const sign = (k, hex, at = new Date().toISOString(), round = R) => ({ wallet: k.w, at, signature: b58encode(cryptoSign(null, Buffer.from(bountyMessage({ round, hash: hashOf(hex), wallet: k.w, at })), k.priv)) });
  // a: a holder signs a fresh rule over the bar: eligible at once
  const previous = await call2({ rule: randoms[2], round: ds.id, ...sign(ALICE, randoms[2], undefined, ds.id) }, '198.51.100.21');
  ok(previous.code === 409 && previous.j.error === 'round_changed' && !previous.j.sign, 'bounty: a stale signed round asks for review without issuing a new signature prompt');
  const s1 = await call2({ rule: randoms[2], round: R, name: 'alice', ...sign(ALICE, randoms[2]) }, '198.51.100.21');
  ok(s1.code === 200 && s1.j.bounty.signed && s1.j.bounty.eligible && s1.j.bounty.wallet === ALICE.w && s1.j.bounty.held === 250000 && s1.j.bounty.reason === null && !s1.j.bounty.claimToken, 'bounty: a holder\'s signed rule over the bar is eligible');
  let elig = await store.get(`challenge/mainnet/rounds/${R}/eligible.json`);
  ok(elig.length === 1 && elig[0].wallet === ALICE.w && elig[0].rule === randoms[2] && elig[0].champion === 3, 'bounty: it joins the round\'s eligible list for the loop');
  // b: a wallet under the minimum scores, is named, is not eligible
  const s2 = await call2({ rule: randoms[3], ...sign(BOB, randoms[3]) }, '198.51.100.22');
  ok(s2.code === 200 && s2.j.bounty.wallet === BOB.w && s2.j.bounty.eligible === false && s2.j.bounty.reason === 'hold', 'bounty: under the minimum hold, scored but not eligible');
  // c: forged, wrong-rule, wrong-round, stale and malformed signatures change nothing
  const forged = { ...sign(BOB, randoms[4]), wallet: ALICE.w };
  const s3 = await call2({ rule: randoms[4], ...forged }, '198.51.100.23');
  ok(s3.code === 400 && s3.j.error === 'bad_sig' && s3.j.sign.includes(`rule: ${hashOf(randoms[4])}`) && !(await store.get(`challenge/mainnet/rounds/${R}/rules/${hashOf(randoms[4])}.json`)), 'bounty: a signature by another key is refused, with the exact text to sign, and nothing is scored');
  ok((await call2({ rule: randoms[4], ...sign(ALICE, randoms[5]) }, '198.51.100.24')).j.error === 'bad_sig', 'bounty: a signature for another rule is refused');
  ok((await call2({ rule: randoms[4], ...sign(ALICE, randoms[4], undefined, 'otherround00000') }, '198.51.100.25')).j.error === 'bad_sig', 'bounty: a signature for another round is refused');
  ok((await call2({ rule: randoms[4], ...sign(ALICE, randoms[4], new Date(Date.now() - 3600e3).toISOString()) }, '198.51.100.26')).j.error === 'bad_sig', 'bounty: a signature an hour old is refused');
  for (const [body, err, m] of [
    [{ rule: randoms[4], wallet: ALICE.w }, 'bad_sig', 'a wallet without a signature'],
    [{ rule: randoms[4], wallet: 'not-a-wallet!', signature: 'x', at: new Date().toISOString() }, 'bad_wallet', 'a malformed wallet'],
    [{ rule: randoms[4], wallet: ALICE.w, signature: '0OIl', at: new Date().toISOString() }, 'bad_sig', 'a non-base58 signature'],
    [{ rule: randoms[4], wallet: ALICE.w, signature: 'abc', at: 'yesterday' }, 'bad_sig', 'a malformed time'],
    [{ rule: randoms[4], claimToken: 'ab'.repeat(16) }, 'bad_sig', 'a claim token without a signature'],
    [{ rule: randoms[4], ...sign(ALICE, randoms[4]), claimToken: '<x>' }, 'bad_sig', 'a malformed claim token'],
  ]) { const x = await call2(body, `198.51.100.${30 + Math.floor(Math.random() * 200)}`); ok(x.code === 400 && x.j.error === err, `bounty: ${m}: ${x.j.error}`); }
  // d: scored unsigned first: only that scorer's token claims it; another wallet cannot take it after
  const u = await call2({ rule: randoms[4], name: 'carol' }, '198.51.100.40');
  const token = u.j.bounty.claimToken;
  ok(u.j.bounty.signed === false && /^[0-9a-f]{32}$/.test(token) && u.j.bounty.reason === 'unsigned', 'claim: an unsigned first score returns a one-time claim token');
  ok(!(await call2({ rule: randoms[4] }, '198.51.100.41')).j.bounty.claimToken, 'claim: a later score of the same rule gets no token');
  const stolen = await call2({ rule: randoms[4], ...sign(BOB, randoms[4]) }, '198.51.100.42');
  ok(stolen.code === 409 && stolen.j.error === 'not_yours', 'claim: copying a rule off the board and signing it is refused (409 not_yours)');
  ok((await call2({ rule: randoms[4], ...sign(BOB, randoms[4]), claimToken: 'ab'.repeat(16) }, '198.51.100.43')).j.error === 'not_yours', 'claim: a wrong token is refused');
  const cl = await call2({ rule: randoms[4], ...sign(ALICE, randoms[4]), claimToken: token }, '198.51.100.44');
  ok(cl.code === 200 && cl.j.cached && cl.j.bounty.eligible && cl.j.bounty.wallet === ALICE.w && cl.j.name === 'carol', 'claim: the first scorer\'s token and signature claim it');
  ok((await call2({ rule: randoms[4], ...sign(BOB, randoms[4]), claimToken: token }, '198.51.100.45')).j.error === 'claimed', 'claim: once claimed, another wallet gets 409 claimed, token or not');
  ok((await call2({ rule: randoms[4], ...sign(ALICE, randoms[4]), claimToken: token }, '198.51.100.46')).j.bounty.eligible === true, 'claim: its own wallet can sign it again');
  // e: the holder sells, signs again: the rule leaves the eligible list
  HOLD.set(ALICE.w, 10);
  const sold = await call2({ rule: randoms[2], ...sign(ALICE, randoms[2]) }, '198.51.100.47');
  elig = await store.get(`challenge/mainnet/rounds/${R}/eligible.json`);
  ok(sold.j.bounty.eligible === false && sold.j.bounty.reason === 'hold' && elig.length === 1 && elig[0].hash === hashOf(randoms[4]), 'bounty: signed again below the minimum, a rule leaves the eligible list');
  HOLD.set(ALICE.w, 250000);
  // f: the board shows short wallets and eligibility; the record keeps no token once claimed, no IP ever
  const brd2 = (await call2(null, '198.51.100.48', '/api/gt/challenge?board=1', 'GET')).j;
  const line = brd2.entries.find((e) => e.hash === hashOf(randoms[4]));
  ok(line.wallet === `${ALICE.w.slice(0, 4)}…${ALICE.w.slice(-4)}` && line.eligible === true && brd2.entries.find((e) => e.hash === hashOf(randoms[3])).eligible === false && brd2.champion.author === 'ai', 'board: entries carry the wallet (short) and eligible; the champion its author');
  const recC = await store.get(`challenge/mainnet/rounds/${R}/rules/${hashOf(randoms[4])}.json`);
  ok(!('tokenHash' in recC) && !JSON.stringify(recC).includes(token), 'claim: the token is never stored, only its hash, and that goes once claimed');
  // g: GET /api/gt/bounty
  const bo = (await call2(null, '198.51.100.49', '/api/gt/bounty', 'GET')).j;
  ok(bo.ok && bo.wallet === BOUNTY_W && bo.balanceSol === 1.5 && bo.rules.minHold === 1000 && bo.rules.margin === 1 && bo.rules.round.id === R && bo.eligible === 1 && Array.isArray(bo.winners) && bo.rules.sign.startsWith('calm: beat the ai bounty'), 'bounty endpoint: wallet, live balance, rules, eligible count, winners');
  ok((await call2({ rule: V3 }, '198.51.100.50', '/api/gt/bounty')).code === 405, 'bounty endpoint: GET only');

  // ---- 5. the loop side: seeds from the eligible list, holders re-read, a winner recorded
  const { communitySeeds, recordWinner, bountyConfig } = await import('../loop/lib/community.mjs');
  const fakeConn = { getParsedTokenAccountsByOwner: async (owner) => ({ value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: String((HOLD.get(owner.toBase58()) ?? 0) * 1e6), decimals: 6 } } } } } }] }) };
  const logs = [];
  ok((await communitySeeds({ conn: fakeConn, liveVersion: 4, store, log: (m) => logs.push(m) })).length === 0 && logs.some((l) => /against v3, not live v4/.test(l)), 'loop: no seeds when the round\'s champion is not the live rule');
  let seeds = await communitySeeds({ conn: fakeConn, liveVersion: 3, store, log: () => {} });
  ok(seeds.length === 1 && seeds[0].hex === randoms[4] && seeds[0].wallet === ALICE.w && seeds[0].round === R, 'loop: the round\'s eligible rules become seeds, with their wallets');
  HOLD.set(ALICE.w, 5);
  seeds = await communitySeeds({ conn: fakeConn, liveVersion: 3, store, log: () => {} });
  ok(seeds.length === 0, 'loop: a holder who sold since is left out of that run');
  HOLD.set(ALICE.w, 250000);
  const author = { wallet: ALICE.w, name: 'carol', hash: hashOf(randoms[4]), round: R };
  ok((await recordWinner({ version: 5, gen: 4, author, activateTx: 'tx5', store })) === true && (await recordWinner({ version: 5, gen: 4, author, activateTx: 'tx5', store })) === false, 'loop: a shipped community rule joins the winners once');
  const cfgW = await bountyConfig(store);
  ok(cfgW.winners.length === 1 && cfgW.winners[0].payoutTx === null && cfgW.wallet === BOUNTY_W && cfgW.minHold === 1000, 'loop: the winner waits for a payout; the settings are kept');
  // Same hash in an earlier round or with a different wallet must never mark a row as shipped.
  cfgW.winners.push(
    { version: 6, round: ds.id, hash: hashOf(randoms[2]), wallet: ALICE.w },
    { version: 7, round: R, hash: hashOf(randoms[3]), wallet: ALICE.w },
    { version: 8, hash: hashOf(randoms[2]), wallet: ALICE.w },
  );
  await store.put('challenge/mainnet/bounty.json', cfgW);
  // At the bar, 1.0006 - 0.0006 is 0.9999999999999999 in JS. Read fresh fixtures past both caches.
  const key = `challenge/mainnet/rounds/${R}/board.json`;
  const board = await store.get(key);
  board.entries.find((e) => e.hash === author.hash).heldOut = 1.0006;
  await store.put(key, board);
  await store.put(`challenge/mainnet/datasets/${R}.json`, { ...dsOf({ ...low, heldOut: 0.0006 }), id: R });
  h2 = (await import(pathToFileURL(out2).href + '?winners')).default;
  const rows = (await call2(null, '198.51.100.51', '/api/gt/challenge/board', 'GET')).j.entries;
  const win = rows.find((e) => e.hash === author.hash);
  ok(win.shipped === true && rows.every((e) => e.hash === author.hash || e.shipped === false), 'board: only a matching round, rule and full wallet earn the shipped badge');
  ok(win.lead === 1 && win.pass === true, 'board: the rounded +1 lead clears the same bar as POST');
  const winners = (await call2(null, '198.51.100.52', '/api/gt/bounty', 'GET')).j.winners;
  ok(winners[0].round === R && winners[0].rule === author.hash && winners.at(-1).round === null, 'bounty: winners expose the original round, or null for legacy records');
  rmSync(out2, { force: true });
}

// ---- 6. evolve: a seeded rule is scored with the rest, and when the search picks it, it carries its author
{
  const { evolve } = await import('../engine/evolve.mjs');
  const res = await evolve({ market: MARKET, inputs: [], parent: G.flat(10000), seed: 7, rounds: 0, pop: 16, elite: 4, useLLM: false, clock: { slotMs: 216, slotsPerMin: SPM, source: 'test' }, log: () => {}, seeds: [{ hex: V3, wallet: ALICE.w, name: 'carol' }] });
  ok(res.community.length === 1 && res.community[0].author === ALICE.w && Number.isFinite(res.community[0].train), 'evolve: the seed is scored on the training days like every candidate');
  ok(res.winner.genome === V3 && res.winner.author === ALICE.w && /^community: carol/.test(res.winner.origin), 'evolve: picked, it is the winner with its author');
  ok(res.tree.find((t) => t.genome === V3)?.author === ALICE.w && res.tree.filter((t) => t.author).length === 1, 'evolve: the tree node carries the author');
  const plain = await evolve({ market: MARKET, inputs: [], parent: G.flat(10000), seed: 7, rounds: 0, pop: 16, elite: 4, useLLM: false, clock: { slotMs: 216, slotsPerMin: SPM, source: 'test' }, log: () => {} });
  ok(plain.winner.author === 'ai' && plain.community.length === 0, 'evolve: with no seeds, the ai is the author');
}
rmSync(out, { force: true });
rmSync(dir, { recursive: true, force: true });
console.log(`challenge: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
