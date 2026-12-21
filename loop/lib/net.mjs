// Which network the loop runs on and which one the public site shows.
//
// data/site-cluster.txt names the network the site shows: "devnet" (the default) or "mainnet". It is
// written by tools/site-switch.mjs. The loop runs on that network unless EIDOS_CLUSTER says otherwise,
// so flipping the file (and restarting the service) moves both together.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SITE_CLUSTER_FILE = join(ROOT, 'data', 'site-cluster.txt');
export const CLUSTERS = ['devnet', 'mainnet', 'local'];

export function siteCluster() {
  const v = (process.env.EIDOS_SITE_CLUSTER || (existsSync(SITE_CLUSTER_FILE) ? readFileSync(SITE_CLUSTER_FILE, 'utf8') : 'devnet')).trim();
  if (v !== 'devnet' && v !== 'mainnet') throw new Error(`site cluster must be devnet or mainnet, not "${v}"`);
  return v;
}

// A process's network is fixed at its first use: a loop that started on devnet stays on devnet even
// if site-switch moves the site to mainnet while it runs (it then publishes to data/site-devnet).
let pinned = null;
export function cluster() {
  if (pinned) return pinned;
  const c = (process.env.EIDOS_CLUSTER || siteCluster()).trim();
  if (!CLUSTERS.includes(c)) throw new Error(`unknown cluster "${c}"`);
  return (pinned = c);
}

// Minutes between search runs (CALM_INTERVAL_MIN overrides). The pool's waiting period (2,250 slots on
// mainnet, 8 to 15 minutes; 750 on devnet) plus a run's few minutes of work fits well inside 30, and
// a proposal is made only when the gate in loop/run.mjs passes.
const INTERVAL = { mainnet: 120, devnet: 30, local: 60 };
export function intervalMin(c = cluster()) {
  return Number(process.env.CALM_INTERVAL_MIN || process.env.EIDOS_INTERVAL_MIN || INTERVAL[c] || 60);
}

/**
 * Mainnet RPC endpoints for the loop, in order: EIDOS_RPC_MAINNET (comma-separated), else the lines of
 * keys/rpc.mainnet.txt (gitignored: a paid endpoint's URL carries its key). The public endpoint is
 * always last, as a slow fallback. URLs are never logged.
 */
export function mainnetRpcs() {
  const file = join(ROOT, 'keys', 'rpc.mainnet.txt');
  const own = (process.env.EIDOS_RPC_MAINNET || (existsSync(file) ? readFileSync(file, 'utf8') : ''))
    .split(/[\s,]+/).map((u) => u.trim()).filter((u) => /^https:\/\//.test(u));
  return [...own, 'https://api.mainnet-beta.solana.com'];
}

/**
 * The clock a generation's replay runs on. The pool's signals decay per slot, so a genome must be
 * bred against the slot rate it will run at. Mainnet: measured now, the median slot time over the
 * last 30 performance samples (one a minute), recorded in the generation so the replay can be
 * repeated. Devnet and local: Solana's 0.4 s target, as before.
 */
export async function slotClock(conn, c = cluster()) {
  if (c !== 'mainnet') return { slotMs: 400, slotsPerMin: 150, source: "Solana's 0.4 s slot target" };
  const samples = (await conn.getRecentPerformanceSamples(30)).filter((s) => s.numSlots > 0 && s.samplePeriodSecs > 0);
  if (samples.length < 10) throw new Error(`only ${samples.length} performance samples`);
  const ms = samples.map((s) => (s.samplePeriodSecs * 1000) / s.numSlots).sort((a, b) => a - b);
  const mid = ms.length >> 1;
  const median = ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2;
  return {
    slotMs: Math.round(median * 10) / 10,
    slotsPerMin: Math.round(60_000 / median),
    source: `measured: median of ${samples.length} mainnet performance samples`,
    samples: samples.length,
    range: [Math.round(ms[0] * 10) / 10, Math.round(ms.at(-1) * 10) / 10],
    measuredAt: new Date().toISOString(),
  };
}
