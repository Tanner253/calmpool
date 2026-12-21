// The quantum check (/quantum): the size model on real mainnet transactions, calm's measured edgenet swap,
// what a visitor may paste, share links, lookups and their failures, and the page itself. No network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { DEFAULT_LIMIT, LIMITS, MEASURED, PQ_SIGNER, advice, inspect, isSecretKey, isSignature, limitToday, lookup, measure, modelParts, parseWire,
  readHash, readInput, resultText, shareHash, todayParts, total, verdict } from '../web-src/quantum-core.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
const EXAMPLES = json('web-src/quantum-examples.json');
const EDGES = json('tests/fixtures/quantum-boundaries.json');
const CASES = json('tests/fixtures/quantum-cases.json');
const ALL = [...EXAMPLES, ...EDGES, ...CASES];
const by = (slug) => ALL.find((x) => x.slug === slug);
const code = (want) => (e) => e.code === want && e.message === e.message.toLowerCase();

test('the size model on each format: replays, unsigned drafts, cuts, extra bytes and bad signer counts', () => {
  const seen = new Set();
  for (const { wire } of ALL) {
    const row = parseWire(wire);
    if (seen.has(row.format)) continue;
    seen.add(row.format);
    assert.deepEqual(parseWire(wire, row.format), row);
    assert.throws(() => parseWire(wire, 2));
    const full = measure(row, row.signers, 12288);
    assert.equal(full.signatures, 3734 * row.signers);
    assert.equal(measure(row, 1, 12288).bytes, row.message + 3734 + 65 * (row.signers - 1));
    const bytes = Buffer.from(wire, 'base64');
    const at = row.format === 'v1' ? row.message : 1;
    bytes.fill(0, at, at + 64 * row.signers);
    assert.deepEqual(parseWire(bytes.toString('base64')), { ...row, tx: '' });
    assert.throws(() => parseWire(bytes.subarray(0, -1).toString('base64')));
    assert.throws(() => parseWire(Buffer.concat([bytes, Buffer.of(0)]).toString('base64')));
    assert.throws(() => measure(row, -1, 12288));
    assert.throws(() => measure(row, row.signers + 1, 12288));
    assert.throws(() => measure(row, 1, -1));
    assert.equal(measure(row, 0, row.message + 65 * row.signers).room, 0);
    assert.equal(measure(row, row.signers, full.bytes - 1).room, -1);
  }
  assert.deepEqual([...seen].sort(), ['legacy', 'v0', 'v1']);
  assert.throws(() => parseWire('invalid!'));
  assert.throws(() => parseWire(''));
  assert.throws(() => parseWire(null));
});

test('eight real transactions on either side of a limit keep their ids, sizes and room', () => {
  assert.equal(EDGES.length, 8);
  assert.equal(new Set(EDGES.map((r) => r.tx)).size, 8);
  assert.deepEqual(EDGES.map((r) => {
    const row = parseWire(r.wire), m = measure(row, row.signers, r.capacity);
    assert.equal(row.tx, r.tx);
    assert.equal(row.signers, r.signers);
    assert.equal(m.bytes, r.full);
    return m.room;
  }), [0, -1, 2, -5, 10, -7, 17, -4]);
});

test('the bundled examples: exact bytes today and with every signer upgraded', () => {
  assert.deepEqual(EXAMPLES.map((e) => {
    const { row } = inspect(e.wire, undefined, e.tx);
    return [e.slug, row.format, row.signers, row.wire, measure(row, row.signers, 0).bytes, ...LIMITS.map((l) => measure(row, row.signers, l.bytes).room)];
  }), [
    ['calm', 'legacy', 1, 1000, 4642, -546, 3550, 7646],
    ['transfer', 'legacy', 1, 215, 3898, 198, 4294, 8390],
    ['pumpswap', 'legacy', 1, 1217, 4867, -771, 3325, 7421],
    ['multi', 'v0', 3, 1193, 12394, -8298, -4202, -106],
  ]);
});

test('header, accounts, instructions and signatures add up to the exact totals', () => {
  for (const { wire, slug } of ALL) {
    const row = parseWire(wire), now = todayParts(wire, row);
    assert.equal(total(now), row.wire, slug);
    assert.equal(row.wire, Buffer.from(wire, 'base64').length);
    for (let pq = 0; pq <= row.signers; pq++) {
      const parts = modelParts(row, pq);
      assert.equal(total(parts), measure(row, pq, 0).bytes, slug);
      for (const v of [...Object.values(parts), ...Object.values(now)]) assert(Number.isSafeInteger(v) && v > 0, slug);
    }
  }
  assert.deepEqual(todayParts(by('calm').wire, parseWire(by('calm').wire)), { header: 35, accounts: 449, instructions: 451, signatures: 65 });
});

test('calm\u2019s measured edgenet swaps: the page\u2019s numbers, the raw packets, and the model on the same message', () => {
  const landed = json('edgenet/results/txs.json').filter((t) => t.landed);
  for (const [side, file, purpose] of [['buy', '08-swap-buy-1', 'Swap SOL to TEST'], ['sell', '08-swap-sell-1', 'Swap TEST to SOL']]) {
    const runs = landed.filter((t) => t.purpose.startsWith(purpose));
    assert.equal(runs.length, 3);
    for (const t of runs) { assert.equal(t.size, MEASURED[side]); assert.deepEqual(t.schemes, ['ML-DSA-44']); }
    const packet = Buffer.from([].concat(json(`edgenet/results/${file}.json`).getTransaction.transaction)[0], 'base64');
    assert.equal(packet.length, MEASURED[side]);
    assert.equal(packet[0], 130); // the v2 format
    // v2 is v1 with another version byte and typed signatures, so the same message can go through the model
    const v1 = Buffer.concat([packet.subarray(0, -PQ_SIGNER), Buffer.alloc(64)]);
    v1[0] = 129;
    assert.equal(measure(parseWire(v1.toString('base64')), 1, 0).bytes, packet.length);
  }
  assert.equal(MEASURED.limit, 8192);
});

test('verdicts, limits and advice', () => {
  assert.equal(verdict(7904), 'fits with 7,904 bytes to spare');
  assert.equal(verdict(-106), '106 bytes over');
  assert.equal(verdict(1), 'fits with 1 byte to spare');
  assert.equal(verdict(-1), '1 byte over');
  assert.equal(verdict(0), 'fits exactly');
  assert.deepEqual(['legacy', 'v0', 'v1'].map(limitToday), [1232, 1232, 4096]);
  const row = (slug) => parseWire(by(slug).wire);
  assert.match(advice(row('calm'), 1, 8192), /3,734 bytes, 80% of the total\. everything else is 908/);
  assert.match(advice(row('multi'), 3, 12288), /lose 106\. at 32 bytes each, that is 4 fewer accounts/);
  assert.match(advice(row('multi'), 3, 8192), /signatures alone are 11,202 bytes/);
  assert.match(advice(row('batch'), 1, 4096), /split into separate transactions/);
  const text = resultText({ name: 'three signers', row: row('multi'), pq: 3, limit: 12288, link: 'https://calmpool.fun/quantum' });
  assert.equal(text, 'calm quantum check: three signers\n1,193 bytes today, 12,394 with ML-DSA-44 (3 of 3 signers)\n106 bytes over at 12,288 bytes (proposed, simd-0784)\na size model, not a security check. https://calmpool.fun/quantum');
});

test('input: signatures, explorer links and base64 are told apart', () => {
  const { tx, wire } = by('calm');
  for (const s of [tx, `  ${tx}\n`, `https://solscan.io/tx/${tx}`, `https://www.solscan.io/tx/${tx}/`, `solscan.io/tx/${tx}?a=1`, `https://explorer.solana.com/tx/${tx}?cluster=mainnet-beta`,
    `https://explorer.solana.com/tx/${tx}#ix-1`, `https://solana.fm/tx/${tx}?cluster=mainnet-solanafmbeta`]) assert.deepEqual(readInput(s), { tx }, s);
  assert.deepEqual(readInput(wire), { wire });
  assert.deepEqual(readInput(`${wire.slice(0, 76)}\n${wire.slice(76)}`), { wire });
  for (const e of ALL) assert.deepEqual(readInput(e.wire), { wire: e.wire });
  const rejects = (s, re) => assert.throws(() => readInput(s), (e) => code('input')(e) && re.test(e.message), String(s).slice(0, 60));
  rejects('', /paste a transaction/);
  rejects(undefined, /paste a transaction/);
  rejects('Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM', /an address, not a transaction/);
  rejects(`https://explorer.solana.com/tx/${tx}?cluster=devnet`, /test network/);
  rejects(`https://explorer.solana.com/tx/${tx}?cluster=custom&customUrl=https://edgenet.solana.com`, /test network/);
  rejects(`https://example.com/tx/${tx}`, /not from solscan/);
  rejects(`https://solscan.io.example.com/tx/${tx}`, /not from solscan/);
  rejects('https://solscan.io/account/Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM', /\/tx\//);
  rejects('https://solscan.io/tx/abc', /not valid/);
  rejects(tx.slice(0, -4), /not a transaction signature/);
  rejects('hello there', /not a transaction signature/);
  rejects(`[${Array(64).fill(7)}]`, /not a transaction signature/);
  rejects('A'.repeat(32772), /too large/);
});

test('a secret key pasted by mistake is not taken for a signature', () => {
  const base58 = (bytes) => { let n = BigInt(`0x${Buffer.from(bytes).toString('hex')}`), s = ''; while (n) { s = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + s; n /= 58n; } return s; };
  const bytes = new Uint8Array(64).fill(9);
  assert(isSignature(base58(bytes)));
  bytes[63] = 200; // no ed25519 signature ends like this; most public keys, the second half of a key file, do
  assert(!isSignature(base58(bytes)));
  assert.throws(() => readInput(base58(bytes)), code('input'));
  assert(!isSignature(base58(new Uint8Array(63).fill(9))));
  assert(!isSignature(base58(new Uint8Array(65).fill(9))));
  for (const e of ALL) assert(isSignature(parseWire(e.wire).tx));
});

test('a secret key that has the shape of a signature is refused before anything is sent', async () => {
  const base58 = (bytes) => { let n = BigInt(`0x${Buffer.from(bytes).toString('hex')}`), s = ''; while (n) { s = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + s; n /= 58n; } return s; };
  let shaped = 0, asked = 0;
  for (let i = 1; shaped < 8 && i < 1000; i++) {
    const seed = new Uint8Array(32).fill(7); seed[0] = i & 255; seed[1] = i >> 8; // made up here, never a wallet
    const key = base58([...seed, ...ed25519.getPublicKey(seed)]);
    assert(await isSecretKey(key));
    if (!isSignature(key)) continue;
    shaped++;
    await assert.rejects(lookup(key, undefined, async () => { asked++; }), (e) => e.code === 'input' && /secret key/.test(e.message));
  }
  assert.equal(shaped, 8); assert.equal(asked, 0);
  for (const e of ALL) assert.equal(await isSecretKey(parseWire(e.wire).tx), false);
});

test('share links: exact round trips, and nothing else is read', () => {
  const { tx } = by('multi');
  assert.equal(shareHash({ tx, signers: 3 }, DEFAULT_LIMIT, 3), `#tx=${tx}`);
  for (const [limit, pq] of [[8192, 3], [12288, 3], [4096, 0], [12288, 2]]) assert.deepEqual(readHash(shareHash({ tx, signers: 3 }, limit, pq)), { tx, limit, pq: pq === 3 ? null : pq });
  assert.equal(shareHash({ tx: '', signers: 1 }, 8192, 1), '');
  for (const h of ['', '#', '#tx=', `#tx=${tx} `, `#tx=${tx}&limit=9999`, `#tx=${tx}&pq=-1`, `#tx=${tx}&pq=1000`, `#tx=${tx}&pq=01`, `#tx=${tx}&x=1`, `#TX=${tx}`, `#a&tx=${tx}`, `#tx=${tx}\n`,
    `#tx=${'1'.repeat(88)}`, '#tx=<img src=x>', `#tx=${tx.slice(1)}0`]) assert.equal(readHash(h), null, h);
});

test('lookups: one getTransaction through the site\u2019s relay, and every failure has its own words', async () => {
  const { tx, wire, slot, time } = by('calm');
  const answer = (status, body) => async (url, init) => { answer.sent = { url, body: JSON.parse(init.body) }; return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }); };
  const result = { slot, blockTime: time, version: 'legacy', meta: { err: null }, transaction: [wire, 'base64'] };
  const got = await lookup(tx, undefined, answer(200, { result }));
  assert.deepEqual(got, { tx, wire, version: 'legacy', slot, time, failed: false });
  assert.equal(answer.sent.url, '/api/rpc');
  assert.deepEqual(answer.sent.body, { jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [tx, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }] });
  assert.equal(inspect(got.wire, got.version, got.tx).row.tx, tx);
  assert.equal((await lookup(tx, undefined, answer(200, { result: { ...result, meta: { err: { InstructionError: [0, 'x'] } }, blockTime: null } }))).failed, true);
  const fails = (want, get) => assert.rejects(lookup(tx, undefined, get), code(want), want);
  await fails('missing', answer(200, { result: null }));
  await fails('busy', answer(429, { error: { code: -32601, message: 'Too many requests' } }));
  await fails('unsupported', answer(200, { error: { code: -32015, message: 'Transaction version (2) is not supported' } }));
  await fails('input', answer(200, { error: { code: -32602, message: 'Invalid param' } }));
  await fails('failed', answer(502, { error: { code: -32601, message: 'x' } }));
  await fails('failed', answer(200, '<html>'));
  await fails('failed', answer(200, {}));
  await fails('failed', answer(200, { result: { transaction: { message: {} } } }));
  await fails('failed', async () => { throw new TypeError('offline'); });
  let asked = false;
  await assert.rejects(lookup('not a signature', undefined, async () => { asked = true; }), code('input'));
  assert.equal(asked, false);
  // an answer for another transaction, or one that is cut short, is never drawn
  assert.throws(() => inspect(by('transfer').wire, 'legacy', tx), code('failed'));
  assert.throws(() => inspect(wire.slice(0, 400), undefined), code('layout'));
  assert.throws(() => inspect(Buffer.concat([Buffer.from([130]), Buffer.alloc(400)]).toString('base64')), code('layout'));
  const old = parseWire(by('multi').wire); // versioned, with lookup tables
  assert.equal(old.format, 'v0');
  assert.equal(old.lookup, 8);
});

test('the page: calm\u2019s frame, honest labels, its first numbers, and nothing the csp would block', () => {
  const html = read('web/quantum.html'), css = read('web/assets/quantum.css');
  const seen = html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<code[^>]*>[\s\S]*?<\/code>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ');
  assert(!/[A-Z]/.test(seen), 'visible copy is lowercase');
  assert(!/<script(?![^>]*\bsrc=)|\sstyle=|\son[a-z]+=|<style/.test(html), 'no inline script, handler or style');
  for (const m of html.matchAll(/<(?:script|link|img)[^>]*(?:src|href)="([^"]+)"/g)) assert(m[1].startsWith('/'), m[1]);
  assert(!/https?:/.test(css) && !/@import/.test(css));
  assert.equal((html.match(/it is a size model|this is a size model/g) || []).length, 1);
  for (const s of ['does not verify signatures', 'does not predict solana’s final format', 'whether anyone’s funds are safe', 'edgenet is a solana test cluster, not mainnet', 'simd-0385, activated', 'simd-0742, draft', 'simd-0784, idea']) assert(html.includes(s), s);
  assert(!/quantum[- ](safe|proof|secure|resistant)|\bfirst\b/.test(seen));
  const calm = by('calm'), { row } = inspect(calm.wire);
  assert(html.includes(`<b id="qc-bytes">${row.wire.toLocaleString('en-US')}</b>`) && html.includes(verdict(1232 - row.wire)));
  for (const l of LIMITS) assert(html.includes(`value="${l.bytes}"`) && html.includes(l.url), String(l.bytes));
  for (const href of ['/proof#pq', '/proof#edgenet', '/source/edgenet/table.md', '/trade']) assert(html.includes(`href="${href}"`), href);
  assert(/id="pq"/.test(read('web/proof.html')) && /id="edgenet"/.test(read('web/proof.html')));
  for (const p of ['web/source/edgenet/table.md', 'web/assets/quantum-og.png']) assert(existsSync(new URL(`../${p}`, import.meta.url)), p);
  // every id the script asks for is on the page
  const ids = new Set([...html.matchAll(/id="qc-([a-z0-9-]+)"/g)].map((m) => m[1]));
  for (const m of read('web-src/quantum.mjs').matchAll(/\b(?:q|put)\('([a-z0-9-]+)'/g)) assert(ids.has(m[1]), `#qc-${m[1]}`);
  for (const l of LIMITS) assert(ids.has(`l${l.bytes}`));
});
