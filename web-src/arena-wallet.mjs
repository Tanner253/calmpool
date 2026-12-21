// /arena's wallet: connect a Wallet Standard wallet (Phantom, Solflare, Backpack) and sign one plain
// text message per score. Sign-message only: nothing here builds, signs or sends a transaction.
import { startDiscovery, walletsFor, onWalletsChanged } from '../site-src/standard.mjs';

/* global __CALM_DEPLOYMENT__ */
const CLUSTER = typeof __CALM_DEPLOYMENT__ !== 'undefined' ? __CALM_DEPLOYMENT__?.cluster : 'mainnet';
export const CHAIN = CLUSTER === 'devnet' ? 'solana:devnet' : 'solana:mainnet';

startDiscovery();
export { onWalletsChanged };
/** Wallets that can sign a message on this cluster. */
export const signers = () => walletsFor(CHAIN, 'solana:signMessage');

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** base58 (bitcoin alphabet), for the signature */
export function b58(bytes) {
  const d = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < d.length; i++) { carry += d[i] << 8; d[i] = carry % 58; carry = (carry / 58) | 0; }
    while (carry) { d.push(carry % 58); carry = (carry / 58) | 0; }
  }
  let out = '';
  for (const byte of bytes) { if (byte) break; out += '1'; }
  for (let i = d.length - 1; i >= 0; i--) out += ALPHA[d[i]];
  return out;
}

export const short = (a) => (a && a.length > 10 ? `${a.slice(0, 3)}\u2026${a.slice(-2)}` : a || '');

/** Connect: called only from a click on that wallet's button. */
export async function connect(w) {
  const res = await w.features['standard:connect'].connect();
  const accounts = res?.accounts?.length ? res.accounts : w.accounts || [];
  const account = accounts.find((a) => (a.chains || [CHAIN]).includes(CHAIN)) || accounts[0];
  if (!account) throw new Error(`${w.name.toLowerCase()} did not share an account.`);
  return {
    name: w.name,
    icon: w.icon,
    address: account.address,
    /** sign `text` (utf-8); returns the signature in base58 */
    async sign(text) {
      const [out] = await w.features['solana:signMessage'].signMessage({ account, message: new TextEncoder().encode(text) });
      if (!out?.signature) throw new Error('the wallet returned no signature.');
      return b58(out.signature);
    },
    async disconnect() { try { await w.features['standard:disconnect']?.disconnect?.(); } catch {} },
  };
}

/** The text signed for one score: what it is, the round, the rule, the wallet, the time. */
// the exact text the API checks (web-src/bounty-core.mjs bountyMessage): round, rule hash, wallet, time
export const message = ({ round, hash, address, at }) => `calm: beat the ai bounty\nround: ${round}\nrule: ${hash}\nwallet: ${address}\nat: ${at}`;
// the rule's id on the board: the first 16 hex of sha-256 over its 160-hex form
export async function ruleHash(hex) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(hex)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}
// whole $calm a wallet holds, read through the site's own rpc relay (read-only)
export async function holding(address, mint) {
  const r = await fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [address, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }] }) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error('balance unread');
  let n = 0;
  for (const a of j.result?.value || []) n += Number(a.account?.data?.parsed?.info?.tokenAmount?.uiAmount ?? 0);
  return n;
}
