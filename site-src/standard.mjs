// Wallet Standard discovery (github.com/wallet-standard), written out so the page needs no library
// for it. Wallets announce themselves; nothing here connects to one or asks it for anything.
// Phantom, Solflare and Backpack all register this way.
const wallets = new Set();
const subscribers = new Set();
const api = Object.freeze({
  register(...ws) {
    for (const w of ws) wallets.add(w);
    subscribers.forEach((f) => f());
    return () => { for (const w of ws) wallets.delete(w); subscribers.forEach((f) => f()); };
  },
});

let started = false;
export function startDiscovery() {
  if (started) return;
  started = true;
  addEventListener('wallet-standard:register-wallet', (e) => { try { e.detail?.(api); } catch {} });
  try { dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api })); } catch {}
}

/** Trading requires transaction signing. The Arena only needs message signing. */
export function walletsFor(chain, feature = 'solana:signTransaction') {
  return [...wallets].filter((w) => w?.features?.['standard:connect'] && w.features[feature] && (w.chains || []).includes(chain));
}

export function onWalletsChanged(f) {
  subscribers.add(f);
  return () => subscribers.delete(f);
}
