// The coin's pump.fun bonding-curve price history, read once from mainnet after graduation and kept:
// a completed curve never trades again, so its series is final. /api/gt/pump serves it in front of the
// PumpSwap pool's series (the build bakes it into the function).
//   node tools/calm-pump-history.mjs
// Reads every succeeded transaction on the curve account (Helius getTransactionsForAddress, pages of 100,
// read only), keeps each minute's last trade price (site-src/venue-legs.mjs curveTick, SOL per coin), and
// writes web/data/pump-curve.mainnet.json: { curve, mint, points [[minute, price]], trades, from, to,
// graduated: { t, slot, tx } } where graduated is the migration to PumpSwap (the transaction that logs
// pump's Migrate instruction; fee sweeps can touch the curve after it).
// The RPC URL comes from keys/rpc.mainnet.txt (gitignored; never printed).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { curveTick } from '../site-src/venue-legs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEP = JSON.parse(readFileSync(join(ROOT, 'data', 'deployment.mainnet.json'), 'utf8'));
if (!DEP.pump?.curve) throw new Error('the mainnet record names no pump.fun curve');
if (DEP.graduated !== true) throw new Error('the curve has not graduated: its history is not final yet');
const URL_ = readFileSync(join(ROOT, 'keys', 'rpc.mainnet.txt'), 'utf8').split(/\r?\n/).map((s) => s.trim()).find((s) => /^https:/.test(s));
if (!URL_) throw new Error('keys/rpc.mainnet.txt has no https endpoint');

async function rpc(method, params) {
  for (let i = 0; ; i++) {
    const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json().catch(() => null);
    if (j?.result) return j.result;
    if (i >= 4) throw new Error(`${method}: ${j?.error?.message || r.status}`);
    await new Promise((s) => setTimeout(s, 1000 * (i + 1)));
  }
}

const txs = [];
let paginationToken;
for (;;) {
  const r = await rpc('getTransactionsForAddress', [DEP.pump.curve, { transactionDetails: 'full', limit: 100, sortOrder: 'asc', encoding: 'json', maxSupportedTransactionVersion: 1, filters: { status: 'succeeded' }, commitment: 'finalized', ...(paginationToken ? { paginationToken } : {}) }]);
  txs.push(...r.data);
  process.stdout.write(`\r${txs.length} transactions`);
  paginationToken = r.paginationToken;
  if (!paginationToken || r.data.length < 100) break;
}
console.log('');
const byMin = new Map();
let trades = 0;
for (const tx of txs) { // oldest first: each minute keeps its last trade
  if (tx.meta?.err) continue;
  const k = curveTick(tx, DEP.mintA);
  if (!k || !Number.isFinite(k.price)) continue;
  trades++;
  byMin.set(Math.floor((tx.blockTime || k.t) / 60) * 60, k.price);
}
const points = [...byMin].sort((a, b) => a[0] - b[0]);
const last = txs.find((tx) => (tx.meta?.logMessages || []).some((l) => /^Program log: Instruction: Migrate(V\d+)?$/.test(l)));
if (!last) throw new Error('no Migrate instruction on the curve: has it really graduated?');
const out = {
  note: 'the pump.fun bonding curve, read once after graduation by tools/calm-pump-history.mjs (final: a completed curve never trades again)',
  curve: DEP.pump.curve, mint: DEP.mintA, trades, transactions: txs.length,
  from: points[0]?.[0] ?? null, to: points[points.length - 1]?.[0] ?? null,
  graduated: { t: last?.blockTime ?? null, slot: last?.slot ?? null, tx: last?.transaction?.signatures?.[0] ?? null },
  points,
};
writeFileSync(join(ROOT, 'web', 'data', 'pump-curve.mainnet.json'), JSON.stringify(out) + '\n');
console.log(`${trades} trades in ${points.length} minutes, ${new Date(out.from * 1000).toISOString()} to ${new Date(out.to * 1000).toISOString()}; graduated ${new Date(out.graduated.t * 1000).toISOString()} (${out.graduated.tx?.slice(0, 8)}…)`);
