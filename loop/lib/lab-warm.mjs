// Keeps the Fee Lab's example buttons warm (site/api/fee-lab.js). Every WARM_MIN minutes, in the loop's
// idle time and only for the network the site shows, it asks the live site for each example address
// (the data-q of the buttons in site-src/fee-lab.html), which refreshes the edge cache before a visitor
// would, and saves each good answer to <site data>/fee-lab/<address>.json. That file ships with the
// next deploy: the function serves it, marked stale with its time, when GeckoTerminal is busy and the
// instance has no read of its own. Nothing here signs or spends anything.
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, siteData } from './paths.mjs';
import { cluster } from './chain.mjs';
import { siteCluster } from './net.mjs';
import { siteOrigin } from '../../site-src/origin.mjs';

const WARM_MIN = Number(process.env.EIDOS_LAB_WARM_MIN || 8);
const ORIGIN = siteOrigin; // CALM_SITE_ORIGIN
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
let last = 0;

/** The example buttons' addresses, from the page source, so the two never drift apart. */
export function examples() {
  const page = join(ROOT, 'site-src', 'fee-lab.html');
  if (!existsSync(page)) return []; // calm's site has no Fee Lab page: nothing to warm
  const html = readFileSync(page, 'utf8');
  return [...new Set([...html.matchAll(/data-q="([^"]+)"/g)].map((m) => m[1]).filter((q) => ADDR.test(q)))];
}

/** One pass, if WARM_MIN minutes have gone by since the last; returns how many it saved. */
export async function warmLab({ log = console.log, force = false, fetchImpl = fetch } = {}) {
  if (cluster() !== siteCluster() || process.env.EIDOS_LAB_WARM === '0') return 0;
  if (!force && Date.now() - last < WARM_MIN * 60_000) return 0;
  last = Date.now();
  const dir = join(siteData(), 'fee-lab');
  mkdirSync(dir, { recursive: true });
  let saved = 0;
  for (const q of examples()) {
    try {
      const r = await fetchImpl(`${ORIGIN()}/api/fee-lab?q=${q}`, { headers: { 'user-agent': 'calm-loop lab-warm' }, signal: AbortSignal.timeout(30_000) });
      const j = r.ok ? await r.json() : null;
      if (!j?.pool?.address || !Array.isArray(j.candles) || j.stale) continue;
      const tmp = join(dir, `${q}.json.tmp`);
      writeFileSync(tmp, JSON.stringify(j));
      renameSync(tmp, join(dir, `${q}.json`));
      saved += 1;
    } catch (e) {
      log(`lab warm ${q.slice(0, 6)}…: ${String(e.message).split('\n')[0]}`);
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  return saved;
}
