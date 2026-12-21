// Test vectors for the Jupiter adapter (jupiter/): pool accounts in the program's byte layout, with
// the quote and the swap accounts the site's own code gives for them. The quotes come from
// client/math.mjs (the JavaScript copy of the pool math, checked against the Lean model by
// loop/jscheck.mjs) and the accounts from client/eidos.mjs (the builder the site signs with), so the
// Rust adapter is checked against code it shares nothing with.
//
//   node jupiter/vectors.mjs   writes jupiter/tests/vectors.json (deterministic; no network)
//
// The genomes are every distinct one published on devnet and mainnet. The mainnet pool's own
// account, as read at a known slot, is in the set as a fixed case.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { decode, fromHex, swap } from '../client/math.mjs';
import { poolAddress, swapIx, vaultAddress, lpAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, PROGRAM_ID } from '../client/eidos.mjs';

const ROOT = join(import.meta.dirname, '..');
const POOL_SIZE = 1360;
let seed = 0x5eed1234n;
const rnd = () => { seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n); return seed >> 11n; };
const below = (n) => (n <= 0n ? 0n : rnd() % n);
const pick = (a) => a[Number(below(BigInt(a.length)))];
const logu = (bits) => { const b = 1n + below(BigInt(bits)); return 1n + below((1n << b) - 1n); };

// every distinct fee rule: calm's launch rule, the fixed test rule, and any published on either network
const genomes = new Set([(await import('../client/v1.mjs')).V1_HEX, JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'rule-a.json'), 'utf8')).genome]);
for (const dir of ['site/data/gens', 'data/site-devnet/gens', 'data/site-mainnet/gens']) {
  let files = [];
  try { files = readdirSync(join(ROOT, dir)); } catch { continue; }
  for (const f of files) if (/^Gen\d+\.json$/.test(f)) genomes.add(JSON.parse(readFileSync(join(ROOT, dir, f), 'utf8')).genome);
}
const GENOMES = [...genomes].sort();

const EIDOS = new PublicKey('4SEbZXjtYpsxCeMPnoswTH3iGezRjsNs4UHLh5Depump'); // Token-2022
const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
const USDC = new PublicKey('EPjFWdd5AufqSSo1qVY9Bq5bZ8rUvHaU1Hm4gsNz2FU8'); // a classic mint, for the no-Token-2022 case
const USER = new PublicKey('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin');
const PAIRS = [
  { mintA: EIDOS, mintB: WSOL, progA: TOKEN_2022_PROGRAM_ID, progB: TOKEN_PROGRAM_ID },
  { mintA: WSOL, mintB: USDC, progA: TOKEN_PROGRAM_ID, progB: TOKEN_PROGRAM_ID },
];

const u = (buf, off, v, n) => { for (let i = 0; i < n; i++) buf[off + i] = Number((BigInt(v) >> BigInt(8 * i)) & 0xffn); };
function poolBytes({ mintA, mintB, genome, ra, rb, supply, vol, drift, anchor, pending }) {
  const d = new Uint8Array(POOL_SIZE);
  d.set(new TextEncoder().encode('CALMPL01'), 0);
  const pool = poolAddress(mintA, mintB);
  d.set([255, 254, 253, 252], 8);
  u(d, 12, 3, 4);
  d.set(USER.toBytes(), 16);
  d.set(mintA.toBytes(), 48);
  d.set(mintB.toBytes(), 80);
  d.set(vaultAddress(pool, mintA).toBytes(), 112);
  d.set(vaultAddress(pool, mintB).toBytes(), 144);
  d.set(lpAddress(pool).toBytes(), 176);
  u(d, 208, 21600, 8);
  u(d, 216, ra, 8); u(d, 224, rb, 8); u(d, 232, supply, 8);
  u(d, 240, vol, 4); u(d, 244, drift < 0 ? (1n << 32n) + BigInt(drift) : drift, 4); u(d, 248, anchor, 8);
  d.set(fromHex(genome), 256);
  if (pending) { d[376] = 1; d.set(fromHex(pick(GENOMES)), 384); u(d, 496, anchor + 21600n, 8); } // pending: never used by a swap
  return d;
}

const metas = (ix) => ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), signer: k.isSigner, writable: k.isWritable }));
const cases = [];
let rejected = 0;
for (let i = 0; cases.length < 600; i++) {
  const pair = pick(PAIRS), genome = pick(GENOMES);
  const g = decode(fromHex(genome));
  const ra = logu(60), rb = logu(60);
  const sig = { vol: Number(below(1_000_001n)), drift: Number(below(2_000_001n)) - 1_000_000, anchor: 400_000_000n + below(100_000_000n) };
  const slot = sig.anchor + (below(4n) === 0n ? 0n : logu(24));
  const dir = below(2n) === 0n ? 'a2b' : 'b2a';
  const x = dir === 'a2b' ? ra : rb;
  const amount = below(3n) === 0n ? logu(64) : 1n + below(x / 50n + 1n);
  const pool = { ra, rb, supply: 1000n + below(1n << 40n), sig };
  const r = swap(g, pool, dir, amount, 0n, slot);
  if (!r) { if (rejected++ > 60) continue; }
  const [inMint, outMint] = dir === 'a2b' ? [pair.mintA, pair.mintB] : [pair.mintB, pair.mintA];
  const ix = swapIx({ user: USER, mintA: pair.mintA, mintB: pair.mintB, dir, amountIn: amount, minOut: r ? r.out : 0n, progA: pair.progA, progB: pair.progB });
  cases.push({
    pool: poolAddress(pair.mintA, pair.mintB).toBase58(),
    data: Buffer.from(poolBytes({ ...pair, genome, ...pool, ...sig, pending: below(5n) === 0n })).toString('base64'),
    progA: pair.progA.toBase58(), progB: pair.progB.toBase58(),
    slot: String(slot), inMint: inMint.toBase58(), outMint: outMint.toBase58(), amount: String(amount),
    out: r ? String(r.out) : null, feeAmount: r ? String(r.feeAmt) : null, feePpm: r ? r.fee : null,
    source: ix.keys[4].pubkey.toBase58(), destination: ix.keys[5].pubkey.toBase58(),
    ixData: Buffer.from(ix.data).toString('hex'), accounts: metas(ix),
  });
}
// the mainnet pool's own account (jupiter/tests/pool-snapshot.json, read once at a known slot), decoded
// by the site's decoder (client/state.mjs), quoted both ways at that slot and a day later
const MAIN = JSON.parse(readFileSync(join(ROOT, 'jupiter/tests/pool-snapshot.json'), 'utf8'));
const { decodePool } = await import('../client/state.mjs');
const mst = decodePool(Buffer.from(MAIN.data, 'base64'));
const mg = decode(mst.genome);
for (const dir of ['a2b', 'b2a']) for (const amount of [1n, 1_000n, 10_000_000n, 1_000_000_000n, 10_000_000_000n, 250_000_000_000n]) for (const later of [0n, 216_000n]) {
  const slot = BigInt(MAIN.slot) + later;
  const r = swap(mg, mst.pool, dir, amount, 0n, slot);
  const mA = new PublicKey(mst.mintA), mB = new PublicKey(mst.mintB);
  const [inMint, outMint] = dir === 'a2b' ? [mA, mB] : [mB, mA];
  const ix = swapIx({ user: USER, mintA: mA, mintB: mB, dir, amountIn: amount, minOut: r ? r.out : 0n, progA: TOKEN_2022_PROGRAM_ID, progB: TOKEN_PROGRAM_ID });
  cases.push({
    pool: MAIN.pool, data: MAIN.data, progA: TOKEN_2022_PROGRAM_ID.toBase58(), progB: TOKEN_PROGRAM_ID.toBase58(),
    slot: String(slot), inMint: inMint.toBase58(), outMint: outMint.toBase58(), amount: String(amount),
    out: r ? String(r.out) : null, feeAmount: r ? String(r.feeAmt) : null, feePpm: r ? r.fee : null,
    source: ix.keys[4].pubkey.toBase58(), destination: ix.keys[5].pubkey.toBase58(),
    ixData: Buffer.from(ix.data).toString('hex'), accounts: metas(ix), mainnet: true,
  });
}
writeFileSync(join(ROOT, 'jupiter/tests/vectors.json'), JSON.stringify({ programId: PROGRAM_ID.toBase58(), user: USER.toBase58(), genomes: GENOMES.length, cases }, null, 0) + '\n');
console.log(`jupiter vectors: ${cases.length} cases (${cases.filter((c) => !c.out).length} the program rejects), ${GENOMES.length} genomes`);
