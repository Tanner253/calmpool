// the chrome of calm's other pages (how): the "demo data" label while demo mode is on
import { config, demoLabel, reveals } from './ui.mjs';
import { applySite } from './site.mjs';
import { caCopy } from './launch.mjs';
import { menus } from './chrome.mjs';

menus();
applySite();
caCopy();
if (document.getElementById('lock-calculator')) import('./lock-calculator.mjs');
if (document.getElementById('holder-desk')) import('./holders.mjs');
if (document.getElementById('unlock-tracker')) import('./unlocks.mjs');
if (document.getElementById('quantum-check')) import('./quantum.mjs');
if (document.getElementById('fee-replay')) import('./coin-page.mjs');
if (document.getElementById('sandwich-check')) import('./sandwich-page.mjs');
if (document.getElementById('bag-check')) import('./bag-page.mjs');

const { demo } = await config();
demoLabel(demo, 'demo data: the home page replays real trades from another solana memecoin through calm\u2019s fee rule. it is not calm\u2019s own market, and nothing there is live.');
reveals();

// /arena: the fee-curve challenge, loaded only there
if (document.getElementById('arena')) import('./arena.mjs');
if (document.getElementById('stake-app')) import('./stake.mjs'); // the devnet staking preview (/stake)
