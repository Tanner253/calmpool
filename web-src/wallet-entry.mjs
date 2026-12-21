// The wallet code, loaded only when someone trades: discovery plus the swap path from site-src/wallet.mjs
// (allowlist check before and after signing, simulation first, the devnet test wallet), and your pool position.
import { startDiscovery, walletsFor } from '../site-src/standard.mjs';
export { connectStandard, connectBurner, balances, prepareSwap, prepareAction, signAndSend, position } from '../site-src/wallet.mjs';
startDiscovery();
export { walletsFor };
