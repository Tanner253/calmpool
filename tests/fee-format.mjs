// The one fee formatter, on the four rules that shipped: each version's quiet fee reads as itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decode, feeOf, fromHex } from '../client/math.mjs';
import { feePct } from '../web-src/fee-format.mjs';

const ROOT = join(import.meta.dirname, '..');
const arena = readFileSync(join(ROOT, 'web-src', 'arena.mjs'), 'utf8');
const RULES = [...arena.matchAll(/^  (\d): '([0-9a-f]{160})'/gm)].map((m) => decode(fromHex(m[2])));

test('the shipped versions keep their own quiet fee, three significant figures', () => {
  assert.equal(RULES.length, 4);
  assert.deepEqual(RULES.map((g) => feePct(feeOf(g, 0, 0, 'a2b'))), ['0.11%', '0.0904%', '0.12%', '0.0653%']);
});

test('below 1% keeps three figures, from 1% one decimal, from 10% none', () => {
  assert.deepEqual([653, 904, 1196, 5000, 9769, 9999, 10_000, 47_075, 99_000, 100_000].map((p) => feePct(p)),
    ['0.0653%', '0.0904%', '0.12%', '0.5%', '0.977%', '1%', '1%', '4.7%', '9.9%', '10%']);
  assert.equal(feePct(98_061, 2), '9.81%');
  assert.equal(feePct(0), '0%');
  for (const bad of [NaN, undefined, Infinity]) assert.equal(feePct(bad), '·');
});

test('no page keeps a fee formatter of its own', () => {
  for (const f of readdirSync(join(ROOT, 'web-src')).filter((x) => /^(ui|feenow|versions|arena|proof|fall)\.mjs$/.test(x))) {
    const src = readFileSync(join(ROOT, 'web-src', f), 'utf8');
    assert.ok(src.includes("'./fee-format.mjs'"), f);
    assert.ok(!/1e4\)?\.toFixed\(2\)|10000\)\.toFixed\(2\)/.test(src), `${f}: two decimals would show v4 as 0.07%`);
  }
});
