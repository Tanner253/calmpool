// The mirror bot: keeps the devnet pool's price near the real SOL/USD price, so the pool between
// generations behaves like a market instead of sitting still. It trades from its own public key
// (keys/mirror.json), and the website labels it. Each step:
//   1. arbitrage: if the pool's price is outside its fee band around SOL/USD, trade it back to the
//      band edge (the same closed form the simulator uses), paying the genome's fee;
//   2. noise: one small trade in a random direction (0.05% to 0.5% of the reserve), so both fee
//      directions and the signals see use.
//   node loop/mirror.mjs           one step
//   node loop/mirror.mjs --fund    mint the bot a float of test tokens (faucet key) and fees (treasury)
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { getOrCreateAssociatedTokenAccount, mintTo, getAccount } from '@solana/spl-token';
import { connection, keypair, deployment, send, readPool, cluster, treasury } from './lib/chain.mjs';
import { swapIx, createAtaIdempotent, ataAddress } from '../client/eidos.mjs';
import { decode, feeOf, decay, swap as quote } from '../client/math.mjs';

async function solUsd() {
  const r = await fetch('https://api.coinbase.com/v2/prices/SOL-USD/spot');
  if (!r.ok) throw new Error(`coinbase ${r.status}`);
  const p = Number((await r.json()).data.amount);
  if (!(p > 0)) throw new Error('bad SOL price');
  return p;
}

export async function fundMirror(conn = connection(), dep = deployment(), log = console.log) {
  if (cluster() === 'mainnet') throw new Error('the price mirror trades test tokens: devnet only');
  const payer = treasury(), faucet = keypair('faucet'), mirror = keypair('mirror');
  const mintA = new PublicKey(dep.mintA), mintB = new PublicKey(dep.mintB);
  const a = await getOrCreateAssociatedTokenAccount(conn, payer, mintA, mirror.publicKey);
  const b = await getOrCreateAssociatedTokenAccount(conn, payer, mintB, mirror.publicKey);
  const wantA = 5_000n * 10n ** BigInt(dep.decimalsA), wantB = BigInt(Math.round(5_000 * dep.seedPrice)) * 10n ** BigInt(dep.decimalsB);
  if (a.amount < wantA / 2n) await mintTo(conn, payer, mintA, a.address, faucet, wantA - a.amount);
  if (b.amount < wantB / 2n) await mintTo(conn, payer, mintB, b.address, faucet, wantB - b.amount);
  const sol = await conn.getBalance(mirror.publicKey);
  if (sol < 0.02e9) await send(conn, [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: mirror.publicKey, lamports: 0.05e9 - sol })], [payer]);
  log(`mirror funded: ${mirror.publicKey.toBase58()}`);
}

export async function mirrorStep(conn = connection(), dep = deployment(), log = console.log) {
  if (cluster() === 'mainnet') throw new Error('the price mirror trades test tokens: devnet only');
  const mirror = keypair('mirror');
  const mintA = new PublicKey(dep.mintA), mintB = new PublicKey(dep.mintB);
  const [st, slot, px] = await Promise.all([readPool(conn, new PublicKey(dep.pool)), conn.getSlot('confirmed'), solUsd()]);
  const g = decode(st.genome);
  const now = BigInt(slot);
  const sig = decay(g.halfLife, st.pool.sig, now);
  const ra = Number(st.pool.ra), rb = Number(st.pool.rb);
  // target price in raw units of B per raw unit of A
  const p = (px * 10 ** dep.decimalsB) / 10 ** dep.decimalsA;
  const P = rb / ra;
  const trades = [];
  const fUp = feeOf(g, sig.vol, sig.drift, 'b2a') / 1e6, fDown = feeOf(g, sig.vol, sig.drift, 'a2b') / 1e6;
  if (P < p * (1 - fUp)) {
    const e = Math.sqrt(p * (1 - fUp) * ra * rb) - rb;
    if (e > 0) trades.push(['b2a', BigInt(Math.floor(e / (1 - fUp))), 'arbitrage']);
  } else if (P > p / (1 - fDown)) {
    const e = Math.sqrt((ra * rb) / (p / (1 - fDown))) - ra;
    if (e > 0) trades.push(['a2b', BigInt(Math.floor(e / (1 - fDown))), 'arbitrage']);
  }
  const dir = Math.random() < 0.5 ? 'a2b' : 'b2a';
  const frac = 0.0005 * Math.exp(Math.random() * Math.log(10));
  trades.push([dir, BigInt(Math.floor((dir === 'a2b' ? ra : rb) * frac)), 'noise']);
  const ixs = [createAtaIdempotent(mirror.publicKey, mirror.publicKey, mintA), createAtaIdempotent(mirror.publicKey, mirror.publicKey, mintB)];
  let pool = { ...st.pool, sig: st.pool.sig };
  const done = [];
  for (const [d, amountIn, why] of trades) {
    if (amountIn <= 0n) continue;
    const q = quote(g, pool, d, amountIn, 0n, now);
    if (!q) continue;
    ixs.push(swapIx({ user: mirror.publicKey, mintA, mintB, dir: d, amountIn, minOut: (q.out * 995n) / 1000n }));
    pool = q.pool;
    done.push(`${why} ${d} ${amountIn} (fee ${(q.fee / 1e4).toFixed(3)}%)`);
  }
  if (ixs.length === 2) return { tx: null, note: 'nothing to do' };
  const tx = await send(conn, ixs, [mirror], { cu: 200_000 });
  log(`mirror: SOL $${px.toFixed(2)}, pool ${(P * 10 ** (dep.decimalsA - dep.decimalsB)).toFixed(2)} → ${done.join('; ')} ${tx}`);
  return { tx, note: done.join('; ') };
}

export async function mirrorBalance(conn = connection(), dep = deployment()) {
  const mirror = keypair('mirror');
  const get = async (mint) => { try { return (await getAccount(conn, ataAddress(mirror.publicKey, new PublicKey(mint)))).amount; } catch { return 0n; } };
  return { sol: await conn.getBalance(mirror.publicKey), a: await get(dep.mintA), b: await get(dep.mintB) };
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replace(/\\/g, '/')}`).href) {
  const conn = connection();
  const dep = deployment();
  if (!dep) throw new Error(`no deployment for ${cluster()}`);
  if (process.argv.includes('--fund')) await fundMirror(conn, dep);
  else await mirrorStep(conn, dep);
}
