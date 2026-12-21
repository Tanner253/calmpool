// The trade API and the wallet code with another calm pool, on a local validator (after
// tests/multipool-local.mjs has opened one):   EIDOS_CLUSTER=local node tests/multipool-api-local.mjs
// Builds site-src/api-v1.mjs and site-src/wallet.mjs as the site build does, with the local records baked
// in, plus one forged record. Quotes, a swap and a two-step deposit on the other pool through
// /api/v1?mint=, signed here and sent; unknown pools and the forged record refused; $CALM untouched.
import { build } from 'esbuild';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { VersionedTransaction, PublicKey, Keypair } from '@solana/web3.js';
import { connection, keypair, deployment, readPool } from '../loop/lib/chain.mjs';
import { ataAddress, lpAddress } from '../client/eidos.mjs';

if (process.env.EIDOS_CLUSTER !== 'local') throw new Error('local only');
const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'data', 'cache', 'multipool-api');
mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, what) => { if (c) pass++; else fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}`); };

const DEP = JSON.parse(readFileSync(join(ROOT, 'data', 'site-local', 'deployment.json'), 'utf8'));
const listed = JSON.parse(readFileSync(join(ROOT, 'data', 'site-local', 'pools.json'), 'utf8')).pools.filter((p) => p.generation != null);
if (!listed.length) throw new Error('no other pool on local: run tests/multipool-local.mjs first');
const P = listed.at(-1);
// a forged record: an address that is not its mints' pool (the wallet must refuse it)
const POOLS = [...listed, { ...P, pool: Keypair.generate().publicKey.toBase58(), mint: Keypair.generate().publicKey.toBase58() }];
const define = {
  __EIDOS_DEPLOYMENT__: JSON.stringify(DEP), __EIDOS_PUMP__: 'null', __EIDOS_POOLS__: JSON.stringify(POOLS),
  __EIDOS_INDEX_RPC__: JSON.stringify('http://127.0.0.1:8899'), __EIDOS_RPC__: JSON.stringify('http://127.0.0.1:8899'), __DEV__: 'true',
  'process.env.NODE_ENV': '"production"',
};
const node = { bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', define, banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" } };
await build({ ...node, entryPoints: [join(ROOT, 'site-src', 'api-v1.mjs')], outfile: join(OUT, 'api.mjs') });
await build({ ...node, entryPoints: [join(ROOT, 'site-src', 'wallet.mjs')], outfile: join(OUT, 'wallet.mjs') });
const url = (f) => `file:///${join(OUT, f).replace(/\\/g, '/')}`;
const api = (await import(url('api.mjs'))).default;
const W = await import(url('wallet.mjs'));

const call = async (method, path, body) => {
  const u = new URL(path, 'http://x');
  const res = { h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await api({ method, url: path, query: Object.fromEntries(u.searchParams), headers: { 'x-forwarded-for': `10.1.0.${Math.floor(Math.random() * 250)}` }, body }, res);
  return res;
};
const conn = connection('local');
const me = keypair('authority');
const signSend = async (b64) => {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'));
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  tx.message.recentBlockhash = blockhash;
  tx.sign([me]);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction(sig, 'confirmed');
  return sig;
};
const eidos0 = JSON.stringify(await readPool(conn, new PublicKey(DEP.pool)), (k, v) => (typeof v === 'bigint' ? String(v) : v));
const before = await readPool(conn, new PublicKey(P.pool));

// quotes
const q = await call('GET', `/api/v1/quote?side=buy&amount=0.01&mint=${P.mint}`);
ok(q.code === 200 && q.body.pool === P.pool && q.body.output.mint === P.mint && q.body.route.length === 1 && q.body.route[0].venue === 'eidos-pool', `quote by mint: ${q.code}, ${q.body.output?.ui} ${q.body.output?.symbol}`);
const qp = await call('GET', `/api/v1/quote?side=sell&amount=100&pool=${P.pool}`);
ok(qp.code === 200 && qp.body.input.mint === P.mint, 'quote by pool address, selling the coin');
const q0 = await call('GET', '/api/v1/quote?side=buy&amount=0.01');
ok(q0.code === 200 && !('pool' in q0.body) && q0.body.output.mint === DEP.mintA, 'no pool given: the $CALM pool, answer unchanged');
const nope = await call('GET', `/api/v1/quote?side=buy&amount=0.01&mint=${Keypair.generate().publicKey.toBase58()}`);
ok(nope.code === 404 && nope.body.error.code === 'unknown_pool', 'an unknown mint: 404 unknown_pool');

// a swap on the other pool through swap-tx
const t = await call('POST', '/api/v1/swap-tx', { wallet: me.publicKey.toBase58(), quote: q.body });
ok(t.code === 200 && t.body.simulated === true, `swap-tx: ${t.code} ${t.body.error?.message ?? ''}`);
if (t.code === 200) await signSend(t.body.transaction);
const after = await readPool(conn, new PublicKey(P.pool));
ok(after.swaps === before.swaps + 1n, 'the swap landed in the other pool');

// the two-step deposit
const dq = await call('GET', `/api/v1/deposit-quote?amount=0.02&mint=${P.mint}`);
ok(dq.code === 200 && dq.body.pool === P.pool, `deposit-quote: ${dq.code}`);
const s1 = await call('POST', '/api/v1/deposit-tx', { wallet: me.publicKey.toBase58(), quote: dq.body, step: 1 });
ok(s1.code === 200, `deposit step 1: ${s1.code} ${s1.body.error?.message ?? ''}`);
if (s1.code === 200) await signSend(s1.body.transaction);
const lp = ataAddress(me.publicKey, lpAddress(new PublicKey(P.pool)));
const sharesBefore = BigInt((await conn.getTokenAccountBalance(lp, 'confirmed').catch(() => ({ value: { amount: '0' } }))).value.amount);
const s2 = await call('POST', '/api/v1/deposit-tx', { wallet: me.publicKey.toBase58(), quote: dq.body, step: 2 });
ok(s2.code === 200, `deposit step 2: ${s2.code} ${s2.body.error?.message ?? ''}`);
if (s2.code === 200) await signSend(s2.body.transaction);
const sharesAfter = BigInt((await conn.getTokenAccountBalance(lp, 'confirmed')).value.amount);
ok(sharesAfter > sharesBefore, `deposited: ${sharesAfter - sharesBefore} more pool shares`);

// the wallet code: only the build's pools, each checked against its own address
let refused = '';
try { W.poolExpect(Keypair.generate().publicKey.toBase58()); } catch (e) { refused = e.message; }
ok(/not one of the calm pools/.test(refused), 'wallet: a pool the build does not list is refused');
refused = '';
try { W.poolExpect(POOLS.at(-1).pool); } catch (e) { refused = e.message; }
ok(/does not match its address/.test(refused), 'wallet: a baked record whose address is not its mints\' pool is refused');
const X = W.poolExpect(P.pool);
ok(X.mintA.toBase58() === P.mint && X.mintB.toBase58() === P.mintB, 'wallet: the listed pool resolves to its own mints');
const prep = await W.prepareAction({ rpc: 'http://127.0.0.1:8899', wallet: { publicKey: me.publicKey.toBase58() }, action: { kind: 'swap', dir: 'b2a', amountIn: 1_000_000n, minOut: 1n }, pool: P.pool });
ok(prep.pool === P.pool, 'wallet: a prepared swap carries its pool');
let sent = '';
try { await W.signAndSend({ rpc: 'http://127.0.0.1:8899', wallet: { publicKey: me.publicKey.toBase58(), sign: async (tx) => { tx.partialSign(me); return tx; } }, prepared: { ...prep, pool: null } }); } catch (e) { sent = e.message; }
ok(/Refused to send/.test(sent), 'wallet: the same transaction presented as a $CALM one is refused before sending');
const sig = await W.signAndSend({ rpc: 'http://127.0.0.1:8899', wallet: { publicKey: me.publicKey.toBase58(), sign: async (tx) => { tx.partialSign(me); return tx; } }, prepared: prep });
ok(typeof sig === 'string', 'wallet: the prepared swap on the other pool signs and lands');

ok(JSON.stringify(await readPool(conn, new PublicKey(DEP.pool)), (k, v) => (typeof v === 'bigint' ? String(v) : v)) === eidos0, 'the $CALM pool is unchanged');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
