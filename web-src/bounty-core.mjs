// The "beat the AI" bounty, the parts every side shares (the challenge API, the loop, tools/calm-bounty.mjs):
// the message a holder signs, its ed25519 check, base58, the holding read from chain, the store's keys.
// No private key is ever involved: a wallet signs in the visitor's browser, the server only verifies.
import { createPublicKey, verify } from 'node:crypto';

export const MINT = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump'; // $calm
export const DEFAULTS = Object.freeze({ minHold: 100_000, margin: 1 }); // whole $calm; bps/day (= the loop's CALM_GATE_MARGIN)
export const SIGN_WINDOW_S = 600; // a signature is accepted within 10 minutes of the time it names
export const SEEDS_MAX = 32; // eligible rules the loop adds to one search, best held-out first
export const BK = (c = 'mainnet') => ({
  config: `challenge/${c}/bounty.json`, // { wallet, minHold, winners[] }: tools/calm-bounty.mjs and the loop write it
  eligible: (round) => `challenge/${c}/rounds/${round}/eligible.json`, // the API writes it, the loop reads it
});

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map([...ALPHA].map((c, i) => [c, i]));
export function b58decode(s) {
  if (typeof s !== 'string' || s.length === 0 || s.length > 128) return null;
  let n = 0n;
  for (const c of s) { const v = MAP.get(c); if (v === undefined) return null; n = n * 58n + BigInt(v); }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c !== '1') break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
}
export function b58encode(b) {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  while (n > 0n) { s = ALPHA[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x !== 0) break; s = '1' + s; }
  return s;
}
/** A Solana address: base58 of exactly 32 bytes, or null. */
export const wallet32 = (s) => { const b = b58decode(s); return b && b.length === 32 ? b : null; };
export const shortWallet = (w) => (typeof w === 'string' && w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w ?? null);

/** The exact text a holder signs (UTF-8, signMessage in Phantom, Solflare, Backpack). */
export const bountyMessage = ({ round, hash, wallet, at }) => `calm: beat the ai bounty\nround: ${round}\nrule: ${hash}\nwallet: ${wallet}\nat: ${at}`;

/** ed25519 over the message's UTF-8 bytes, with the wallet as the public key. */
export function verifySig(walletB58, message, sigB58) {
  const pub = wallet32(walletB58), sig = b58decode(sigB58);
  if (!pub || !sig || sig.length !== 64) return false;
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pub).toString('base64url') }, format: 'jwk' });
    return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(sig));
  } catch { return false; }
}

/** Whole $calm a wallet holds, from getTokenAccountsByOwner (jsonParsed) over the mint, any token program. */
export async function holding(rpc, wallet, mint = MINT) {
  const r = await rpc('getTokenAccountsByOwner', [wallet, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  let units = 0n, decimals = 6;
  for (const a of r?.value || []) {
    const t = a.account?.data?.parsed?.info?.tokenAmount;
    if (t?.amount != null) { units += BigInt(t.amount); decimals = t.decimals ?? decimals; }
  }
  return Number(units) / 10 ** decimals;
}
