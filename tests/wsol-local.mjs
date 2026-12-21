// The site's own wallet code (site-src/wallet.mjs, built as for mainnet) against a coin/SOL pool on a
// local validator: buy the coin with SOL, sell some back for SOL, deposit both, withdraw. Each
// transaction goes through the allowlist, simulation, signing and sending exactly as on the site; the
// wrapped-SOL account must be closed again after every one, and SOL must move only as quoted.
//   node tests/wsol-local.mjs [data/deployment.local.<pool>.json]   (a pool whose B side is wrapped SOL)
import { build } from 'esbuild';
import { readFileSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { ataAddress, lpAddress } from '../client/eidos.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RPC = 'http://127.0.0.1:8899';
const WSOL = 'So11111111111111111111111111111111111111112';
// default: the newest local coin/SOL record (older ones may name pools from a reset ledger)
const file = process.argv[2] || readdirSync(join(ROOT, 'data')).map((f) => join(ROOT, 'data', f)).filter((f) => /deployment\.local.*\.json$/.test(f) && JSON.parse(readFileSync(f, 'utf8')).mintB === WSOL).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!file) throw new Error('no local coin/SOL pool: open one with the launch console on ?dev&net=local');
const dep = { ...JSON.parse(readFileSync(file, 'utf8')), cluster: 'mainnet', symbolA: 'COIN', symbolB: 'SOL' }; // built as the mainnet site would be

const out = join(ROOT, 'data', 'cache', 'wallet-node.mjs');
mkdirSync(dirname(out), { recursive: true });
await build({
  entryPoints: [join(ROOT, 'site-src', 'wallet.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: ['node20'],
  define: { __EIDOS_DEPLOYMENT__: JSON.stringify(dep), __DEV__: 'true' }, logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
});
const W = await import(pathToFileURL(out).href + `?t=${Date.now()}`);

const conn = new Connection(RPC, 'confirmed');
const kp = Keypair.generate();
const wallet = { kind: 'test key', burner: false, publicKey: kp.publicKey.toBase58(), async sign(tx) { tx.partialSign(kp); return tx; } };
await conn.confirmTransaction(await conn.requestAirdrop(kp.publicKey, 5 * LAMPORTS_PER_SOL), 'confirmed');

const progA = new PublicKey(dep.tokenProgramA || 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'); // the coin's token program (Token-2022 for a pump.fun coin)
const user = kp.publicKey, mintA = new PublicKey(dep.mintA), coinAta = ataAddress(user, mintA, progA), wsolAta = ataAddress(user, new PublicKey(WSOL)), lp = lpAddress(new PublicKey(dep.pool), new PublicKey(dep.programId));
const sol = () => conn.getBalance(user, 'confirmed');
const tok = async (a) => { try { return BigInt((await conn.getTokenAccountBalance(a, 'confirmed')).value.amount); } catch { return 0n; } };
const wrappedGone = async () => !(await conn.getAccountInfo(wsolAta, 'confirmed'));
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
const run = async (action) => { const p = await W.prepareAction({ rpc: RPC, wallet, action }); await W.signAndSend({ rpc: RPC, wallet, prepared: p }); return p; };

// buy: pay 0.5 SOL
{
  const before = await sol();
  const p = await run({ kind: 'swap', dir: 'b2a', amountIn: 500_000_000n, minOut: 1n });
  const spent = before - (await sol());
  const coin = await tok(coinAta);
  check(p.wraps && coin > 0n, `buy with SOL: received ${coin} coin units`);
  // 0.5 SOL, the coin account's rent (kept: it is yours), the fee; the wrapped-SOL account's rent comes back
  check(spent >= 500_000_000 && spent < 500_000_000 + 2_100_000 + 20_000, `buy with SOL: spent ${spent / 1e9} SOL (0.5 + coin-account rent + fee)`);
  check(await wrappedGone(), 'buy with SOL: the wrapped-SOL account is closed again');
}
// sell half the coin for SOL
{
  const coin = await tok(coinAta);
  const before = await sol();
  await run({ kind: 'swap', dir: 'a2b', amountIn: coin / 2n, minOut: 1n });
  const got = (await sol()) - before;
  check(got > 0, `sell for SOL: received ${got / 1e9} SOL`);
  check((await tok(coinAta)) === coin - coin / 2n, 'sell for SOL: exactly half the coin left');
  check(await wrappedGone(), 'sell for SOL: the wrapped-SOL account is closed again');
}
// deposit the rest of the coin with SOL (at most 1 SOL), then withdraw everything
{
  const coin = await tok(coinAta);
  const before = await sol();
  await run({ kind: 'add', maxA: coin, maxB: 1_000_000_000n, minShares: 1n });
  const shares = await tok(ataAddress(user, lp));
  const spent = before - (await sol());
  check(shares > 0n, `deposit: ${shares} pool shares`);
  check(spent > 0 && spent <= 1_000_000_000 + 2_100_000 + 20_000, `deposit: spent ${spent / 1e9} SOL, no more than the 1 SOL maximum (+ share-account rent, fee)`);
  check(await wrappedGone(), 'deposit: unused SOL came back and the wrapped-SOL account is closed');
  const s0 = await sol();
  await run({ kind: 'remove', shares, minA: 1n, minB: 1n });
  check((await tok(ataAddress(user, lp))) === 0n, 'withdraw: all shares redeemed');
  check((await sol()) > s0 && (await tok(coinAta)) > 0n, 'withdraw: SOL and coin back in the wallet');
  check(await wrappedGone(), 'withdraw: the wrapped-SOL account is closed again');
}
// the builder refuses what the allowlist refuses: a burner on a mainnet build
try { W.connectBurner(); check(false, 'a mainnet build has no burner'); } catch (e) { check(/no burner on mainnet/.test(e.message), 'a mainnet build has no burner'); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
