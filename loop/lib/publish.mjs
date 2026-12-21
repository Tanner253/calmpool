// Publish generation artifacts to site/data and redeploy the static site.
import { writeFileSync, readFileSync, mkdirSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, SITE, siteData } from './paths.mjs';
import { certName, certPath } from './cert.mjs';
import { cluster, siteCluster, intervalMin } from './net.mjs';

// where this network's generations go, decided at each write (loop/lib/paths.mjs)
const GENS = () => join(siteData(), 'gens');
const CERTS = () => join(siteData(), 'certs');

export function publicDeployment(dep) {
  const keep = ['cluster', 'programId', 'pool', 'mintA', 'mintB', 'symbolA', 'symbolB', 'decimalsA', 'decimalsB', 'tokenProgramA', 'tokenProgramB', 'vaultA', 'vaultB', 'lpMint', 'authority', 'faucet', 'mirror', 'timelockSlots', 'seedPrice', 'createdAt', 'initTx', 'depositTx', 'gen0Cert'];
  return Object.fromEntries(keep.filter((k) => dep[k] !== undefined).map((k) => [k, dep[k]]));
}

export function writeDeployment(dep) {
  mkdirSync(siteData(), { recursive: true });
  writeFileSync(join(siteData(), 'deployment.json'), JSON.stringify(publicDeployment(dep), null, 1));
}

export function writeGeneration(rec) {
  const gens = GENS(), certs = CERTS();
  mkdirSync(gens, { recursive: true });
  mkdirSync(certs, { recursive: true });
  const name = certName(rec.gen);
  writeFileSync(join(gens, `${name}.json`), JSON.stringify(rec));
  copyFileSync(certPath(rec.gen), join(certs, `${name}.lean`));
  rebuildLineage();
}

/** A proposal's certificate, published as soon as it is proposed, so anyone can check it in the timelock. */
export function publishCert(gen) {
  const certs = CERTS();
  mkdirSync(certs, { recursive: true });
  copyFileSync(certPath(gen), join(certs, `${certName(gen)}.lean`));
}

export function readGeneration(gen) {
  const p = join(GENS(), `${certName(gen)}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

export function rebuildLineage() {
  const dir = GENS();
  const gens = existsSync(dir)
    ? readdirSync(dir).filter((f) => /^(Gen|Local)\d{4}\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
    : [];
  const lineage = {
    updated: new Date().toISOString(),
    intervalMin: intervalMin(),
    generations: gens.map((g) => ({
      gen: g.gen,
      parent: g.parentGen,
      time: g.activatedAt || g.time,
      genome: g.genome,
      origin: g.origin,
      description: g.description,
      score: { train: g.scores?.winner?.train?.score ?? null, test: g.scores?.winner?.test?.score ?? null, all: g.scores?.winner?.all?.score ?? null },
      parentTest: g.scores?.parent?.test?.score ?? null,
      flatTest: g.scores?.bestFlat?.test?.score ?? null,
      certHash: g.cert?.hash,
      llm: Boolean(g.llm?.used),
      evaluated: g.evolution?.evaluated ?? 0,
      siblings: (g.evolution?.leaderboard || []).filter((x) => x.genome !== g.genome).slice(0, 5).map((x) => ({ score: x.score, origin: x.origin })),
      activateTx: g.chain?.activateTx ?? null,
      // the slot rate its replay ran at; absent before mainnet generation 2 (0.4 s, the target)
      ...(g.clock ? { clock: { slotMs: g.clock.slotMs, slotsPerMin: g.clock.slotsPerMin, source: g.clock.source } } : {}),
    })),
  };
  writeFileSync(join(siteData(), 'lineage.json'), JSON.stringify(lineage, null, 1));
  return lineage;
}

/**
 * calm's site is built and deployed on its own (tools/calm-web-build.mjs); the loop publishes through
 * the tree store and never deploys. Kept as a no-op so older call sites stay harmless.
 */
export function deploySite() { return { ok: false, skipped: true }; }

/** Eidos's site deploy, unused by calm (tools/site-build.mjs is gone). */
function deploySiteEidos(log = console.log) {
  // only the network the site shows redeploys it (loop/lib/net.mjs)
  if (process.env.EIDOS_NO_DEPLOY === '1' || cluster() !== siteCluster()) return { ok: false, skipped: true };
  // data/hold-deploy pauses site deploys (on-chain generations continue) while the site is being edited.
  if (existsSync(join(ROOT, 'data', 'hold-deploy'))) { log('deploy: held (data/hold-deploy)'); return { ok: false, skipped: true }; }
  const b = spawnSync(process.execPath, [join(ROOT, 'tools', 'site-build.mjs')], { cwd: ROOT, encoding: 'utf8' });
  if (b.status !== 0) { log(`deploy: site build failed ${b.stderr?.slice(0, 300)}`); return { ok: false }; }
  const cmd = process.platform === 'win32' ? 'vercel.cmd' : 'vercel';
  const r = spawnSync(cmd, ['deploy', '--prod', '--yes', ...(process.env.VERCEL_TOKEN ? ['--token', process.env.VERCEL_TOKEN] : [])], { cwd: SITE, encoding: 'utf8', shell: process.platform === 'win32', timeout: 10 * 60 * 1000 });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const url = (out.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/g) || []).pop() || null;
  log(`deploy: ${r.status === 0 ? 'ok' : 'failed'}`); // the deployment URL names the hosting account: not logged
  return { ok: r.status === 0, url, log: out.split('\n').filter((l) => !/token|secret/i.test(l)).slice(-12).join('\n') };
}
