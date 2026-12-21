// Live progress for the site: site/data/progress.json, rewritten at each phase change and after each
// round of the search, and deployed so the lab can show a generation being bred.
//
// The search never waits for it. Deploys run in the background one at a time (a vercel deploy of the
// site as built, about 15 s, no rebuild); a newer state that arrives while one is uploading replaces
// any state still waiting, so only the latest goes out next. Before the loop's own full deploy,
// run.mjs awaits progressIdle() so an older progress deploy can never land after it.
// Deploys are skipped when the site shows another network, when data/hold-deploy exists, or with
// EIDOS_NO_DEPLOY=1, exactly as for the loop's own deploys.
import { writeFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './paths.mjs';
import { cluster, siteCluster } from './net.mjs';

const SITE = join(ROOT, 'site');
const FILE = join(SITE, 'data', 'progress.json');
const MIN_GAP_MS = 20_000; // at most one progress deploy started every 20 s

let state = {};
let running = null;
let waiting = false;
let lastStart = 0;

// calm: the loop never deploys the site (it publishes through the tree store), so progress is written
// locally only.
const deployable = () => false;

function write() {
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...state, cluster: cluster(), updated: new Date().toISOString() }, null, 1));
  renameSync(tmp, FILE);
}

function deployOnce(log) {
  lastStart = Date.now();
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'vercel.cmd' : 'vercel';
    const args = ['deploy', '--prod', '--yes', ...(process.env.VERCEL_TOKEN ? ['--token', process.env.VERCEL_TOKEN] : [])];
    let p;
    try { p = spawn(cmd, args, { cwd: SITE, shell: process.platform === 'win32', stdio: 'ignore', windowsHide: true }); } catch (e) { log(`progress deploy failed to start: ${e.message}`); resolve(false); return; }
    const kill = setTimeout(() => p.kill(), 5 * 60_000);
    p.on('error', () => { clearTimeout(kill); resolve(false); });
    p.on('exit', (code) => { clearTimeout(kill); if (code !== 0) log(`progress deploy: failed (${code})`); resolve(code === 0); });
  });
}

function pump(log) {
  if (running || !waiting || !deployable()) return;
  waiting = false;
  const gap = Math.max(0, MIN_GAP_MS - (Date.now() - lastStart));
  running = new Promise((r) => setTimeout(r, gap)).then(() => { write(); return deployOnce(log); }).finally(() => { running = null; pump(log); });
}

/**
 * Merge `patch` into the published progress and queue a deploy. `replace` starts a fresh state (a
 * new generation, or idle). Never throws: progress is a courtesy, not part of the loop.
 */
export function publishProgress(patch, { replace = false, deploy = true, log = () => {} } = {}) {
  try {
    state = replace ? { ...patch } : { ...state, ...patch };
    if (patch.phase && patch.phase !== state.phaseLog?.at(-1)?.phase) {
      state.phaseLog = [...(replace ? [] : state.phaseLog || []), { phase: patch.phase, at: new Date().toISOString() }];
    }
    write();
    if (deploy) { waiting = true; pump(log); }
  } catch (e) { log(`progress: ${e.message}`); }
}

/** Resolves once no progress deploy is running or waiting (call before a full site deploy). */
export async function progressIdle() {
  waiting = false;
  while (running) await running;
}
