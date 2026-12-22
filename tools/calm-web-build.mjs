// Build calm's site into web/ (deployed as the Vercel project "calm"):
//   web/assets/home.js, proof.js, page.js (+ chunks/)  the page scripts; the wallet code loads only on first trade
//   web/api/config.js, rpc.js, faucet.js      the functions (tools/calm-api-build.mjs)
//   web/source/v<N>.lean, web/source/lean/    the certificates and the lean proofs, as served text
// The deployment (program, pool, coin) comes from web/data/deployment.json, written by
// loop/setup-calm.mjs on devnet (the owner's launch replaces it for mainnet).
//   node tools/calm-web-build.mjs
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
import { buildApi, deployments, defaultCluster, publicRecord } from './calm-api-build.mjs';
import { seedOf, SEEDS } from '../client/v1.mjs';
import { createHash } from 'node:crypto';
import { readCommitment, commitmentProblems } from './commitment.mjs';
import { PublicKey } from '@solana/web3.js';
import { applyNav, footNav, headerNav, menuSheet, MENU_BUTTON, testNet } from '../web-src/nav-links.mjs';
import { decode as decodeGenome, fromHex as ruleBytes } from '../client/math.mjs';
const decodeRule = (hex) => decodeGenome(ruleBytes(hex));
const DEPS = deployments();
const DEP = DEPS[defaultCluster(DEPS)]; // CALM_CLUSTER picks the record; mainnet once it exists
const PROGRAM = JSON.parse(readFileSync(join(WEB, 'data', 'program.json'), 'utf8'));
const NET = DEP.cluster;
if (NET !== 'devnet' && NET !== 'mainnet') throw new Error(`deployment cluster must be devnet or mainnet, not ${NET}`);
// what the browser gets: public addresses, numbers and flags only (PUBLIC_KEYS in calm-api-build.mjs)
const PUB = publicRecord(DEP);
const X_URL = process.env.CALM_X_URL || 'https://x.com/CalmPool';
// set once the coin leaves pump.fun's curve: the swap sheet then compares against PumpSwap, not the curve.
// The record carries it (tools/calm-record.mjs reads it from chain), so a plain rebuild keeps it.
const GRADUATED = process.env.CALM_GRADUATED === '1' || DEP.graduated === true;

// the served paths of the chunks a page script needs at once: its static imports, and those of the
// dynamic imports named in `also`
function preloads(meta, entry, also = []) {
  const path = (p) => '/' + p.replace(/\\/g, '/').replace(/^.*?web\//, '');
  const outs = Object.entries(meta.outputs);
  const from = (o) => (o?.imports ?? []).filter((i) => i.kind === 'import-statement').map((i) => path(i.path));
  const out = outs.find(([, o]) => o.entryPoint?.endsWith(`/${entry}`))?.[1];
  const list = from(out);
  for (const name of also) {
    const hit = outs.find(([p, o]) => o.entryPoint?.endsWith(`/${name}`) && out?.imports.some((i) => i.kind === 'dynamic-import' && path(i.path) === path(p)));
    if (hit) list.push(path(hit[0]), ...from(hit[1]));
  }
  return [...new Set(list)];
}
rmSync(join(WEB, 'assets', 'chunks'), { recursive: true, force: true });
const built = await build({
  metafile: true,
  entryPoints: { home: join(ROOT, 'web-src', 'home.mjs'), proof: join(ROOT, 'web-src', 'proof.mjs'), page: join(ROOT, 'web-src', 'page.mjs'), trade: join(ROOT, 'web-src', 'trade-page.mjs') },
  outdir: join(WEB, 'assets'),
  chunkNames: 'chunks/[name]-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  legalComments: 'none',
  define: {
    __CALM_DEPLOYMENT__: JSON.stringify(PUB),
    __CALM_PROGRAM__: JSON.stringify({ executableHash: PROGRAM.executableHash }),
    __CALM_X__: JSON.stringify(X_URL),
    __CALM_GRADUATED__: JSON.stringify(GRADUATED),
    __EIDOS_DEPLOYMENT__: JSON.stringify(PUB), // the wallet module's name for the same record
    __EIDOS_POOLS__: '[]',
    __EIDOS_PUMP__: 'null',
    'process.env.NODE_ENV': '"production"',
  },
  logLevel: 'warning',
});

// preload every chunk home.js and trade.js import statically, so the browser fetches them alongside the
// page script, not after it. On mainnet both pages always load the live reader next, so its chunk goes too.
for (const [entry, file] of [['home.mjs', 'index.html'], ['trade-page.mjs', 'trade.html']]) {
  const chunks = preloads(built.metafile, entry, NET === 'mainnet' ? ['live.mjs'] : []);
  const page = join(WEB, file);
  const html = readFileSync(page, 'utf8');
  if (!/<!-- chunks -->[\s\S]*?<!-- \/chunks -->/.test(html)) throw new Error(`web/${file} has no <!-- chunks --> block`);
  const tags = chunks.map((c) => `<link rel="modulepreload" href="${c}">`).join('\n');
  const next = html.replace(/<!-- chunks -->[\s\S]*?<!-- \/chunks -->/, `<!-- chunks -->${tags ? `\n${tags}\n` : ''}<!-- /chunks -->`);
  if (next !== html) writeFileSync(page, next);
}
// the header links, the phone menu and the footer links of every page, from the one list in web-src/nav-links.mjs
const TESTNET = testNet(JSON.parse(readFileSync(join(WEB, 'data', 'stake.json'), 'utf8')));
for (const file of readdirSync(WEB).filter((f) => f.endsWith('.html'))) {
  const html = readFileSync(join(WEB, file), 'utf8'), next = applyNav(html, file, TESTNET);
  if (next !== html) writeFileSync(join(WEB, file), next);
}

// the functions (config, rpc, faucet): tools/calm-api-build.mjs
await buildApi();

// certificates: version N is the certificate the pool stored for generation N-1, byte for byte
// Mainnet's certificates are in Certs/Mainnet/ (loop/lib/cert.mjs), its seed Gen0000.lean among them: mainnet
// opens on its own rule (client/v1.mjs); devnet's are in Certs/. The new set is read before the old files are
// cleared, so a failed read leaves the last build's certificates in place.
const certDir = join(ROOT, 'proofs', 'Certs', ...(NET === 'mainnet' ? ['Mainnet'] : []));
const seed = join(ROOT, 'proofs', ...seedOf(NET).cert.split('/')); // the network's version 1
const certSet = new Map([['v1.lean', seed]]);
for (const f of (existsSync(certDir) ? readdirSync(certDir) : []).filter((f) => /^Gen\d{4}\.lean$/.test(f))) certSet.set(`v${Number(f.slice(3, 7)) + 1}.lean`, join(certDir, f));
if (!existsSync(seed)) throw new Error(`missing ${seed}`);
mkdirSync(join(WEB, 'source', 'lean', 'Calm'), { recursive: true });
for (const f of readdirSync(join(WEB, 'source')).filter((f) => /^v\d+\.lean$/.test(f) && !certSet.has(f))) rmSync(join(WEB, 'source', f));
for (const [out, src] of certSet) copyFileSync(src, join(WEB, 'source', out));

// the lean model, as plain text, with a list: download every file, keep the folders, run lake build.
// The served lakefile names only what is served (Calm and the certificates, never Main.lean, the
// reference executable); each certificate is served twice, as /source/v<N>.lean (the hash on chain) and
// at its place in the lean tree, Certs/GenNNNN.lean (Certs/Mainnet/ for mainnet's later versions).
const LEAN = join(WEB, 'source', 'lean');
rmSync(join(LEAN, 'Certs'), { recursive: true, force: true });
for (const f of ['Main.lean', 'lake-manifest.json']) rmSync(join(LEAN, f), { force: true });
const certTree = [...certSet.values()].map((src) => src.slice(join(ROOT, 'proofs').length + 1).replace(/\\/g, '/'));
// before launch, every build also serves mainnet's version 1 at its place in the tree: the site commits to it
if (!certTree.includes(SEEDS.mainnet.cert)) certTree.push(SEEDS.mainnet.cert);
const leanFiles = [['Calm.lean', 'Calm.lean'], ...readdirSync(join(ROOT, 'proofs', 'Calm')).filter((f) => f.endsWith('.lean')).sort().map((f) => [`Calm/${f}`, join('Calm', f)]), ...certTree.map((c) => [c, c]), ['lean-toolchain', 'lean-toolchain']];
for (const [out, src] of leanFiles) { mkdirSync(dirname(join(LEAN, out)), { recursive: true }); copyFileSync(join(ROOT, 'proofs', src), join(LEAN, out)); }
writeFileSync(join(LEAN, 'lakefile.toml'), 'name = "calm"\nversion = "1.0.0"\ndefaultTargets = ["Calm", "Certs"]\n\n[[lean_lib]]\nname = "Calm"\n\n[[lean_lib]]\nname = "Certs"\nglobs = ["Certs.+"]\n');
leanFiles.splice(leanFiles.length - 1, 0, ['lakefile.toml', null]);
const certs = readdirSync(join(WEB, 'source')).filter((f) => /^v\d+\.lean$/.test(f)).sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10));
writeFileSync(join(WEB, 'source', 'lean', 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>calm: the proofs</title><meta name="robots" content="noindex"><link rel="icon" href="/assets/mark.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/calm.css"></head>
<body><header class="top"><div class="top-in"><a class="brand" href="/" aria-label="calm home"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="47"/><path d="M24 50 L76 50"/></svg><span>calm</span></a>${headerNav('proofs', TESTNET)}<div class="top-r">${MENU_BUTTON}</div></div></header>
${menuSheet('proofs', TESTNET)}
<main class="wrap page"><div class="prose"><h1>the proofs</h1>
<p class="small">lean 4 (${readFileSync(join(ROOT, 'proofs', 'lean-toolchain'), 'utf8').trim()}). download every file below, keep the folders as shown, and run <code class="mono">lake build</code> in that folder. it checks the model and every certificate.</p>
<ul class="facts">${leanFiles.map(([out]) => `<li class="glass"><a href="/source/lean/${out}">${out}</a></li>`).join('')}</ul>
<p class="small">certificates: ${certs.map((f) => `<a href="/source/${f}">${f}</a>`).join(' ')}</p></div></main>
<footer class="foot"><div class="wrap foot-in">${footNav('proofs', TESTNET)}</div></footer>
<script type="module" src="/assets/page.js"></script></body></html>
`);
// the launch commitment (web/data/launch-rule.json): the rule and certificate mainnet's pool opens on, and the
// program build the console deploys. The pool stores the certificate's sha256 at init_pool; anyone can hash the
// file served at certificate.path and compare.
{
  const LAUNCH_PROGRAM = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw';
  const certBytes = readFileSync(join(ROOT, 'proofs', ...SEEDS.mainnet.cert.split('/')));
  if (!certBytes.toString('utf8').includes(SEEDS.mainnet.hex)) throw new Error(`proofs/${SEEDS.mainnet.cert} does not certify mainnet's version 1`);
  const served = readFileSync(join(LEAN, ...SEEDS.mainnet.cert.split('/')));
  if (!served.equals(certBytes)) throw new Error('the served mainnet certificate differs from proofs/');
  const prog = JSON.parse(readFileSync(join(WEB, 'data', 'program.json'), 'utf8'));
  // launch/commitment.json is frozen: the build refuses a repo whose rule, certificate or build drifted from it
  const commit = readCommitment();
  const drift = commitmentProblems(commit, { ruleHex: SEEDS.mainnet.hex, certBytes, executableHash: prog.executableHash });
  if (commit.programId !== LAUNCH_PROGRAM || commit.certificate.path !== `proofs/${SEEDS.mainnet.cert}`) drift.push('launch/commitment.json names another program or certificate path');
  if (drift.length) throw new Error(`the repo no longer matches launch/commitment.json: ${drift.join('; ')}`);
  const [pd] = PublicKey.findProgramAddressSync([new PublicKey(LAUNCH_PROGRAM).toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'));
  const g = decodeRule(SEEDS.mainnet.hex);
  writeFileSync(join(WEB, 'data', 'launch-rule.json'), JSON.stringify({
    cluster: 'mainnet', programId: LAUNCH_PROGRAM, programData: pd.toBase58(),
    rule: { hex: SEEDS.mainnet.hex, floorPct: g.feeMin / 1e4, capPct: g.feeMax / 1e4, halfLifeSlots: g.halfLife },
    certificate: { path: `/source/lean/${SEEDS.mainnet.cert}`, sha256: createHash('sha256').update(certBytes).digest('hex') },
    program: { executableHash: prog.executableHash, bytes: prog.bytes, toolchain: prog.toolchain },
  }, null, 1) + '\n');
}
console.log(`calm site built for ${NET}: pool ${DEP.pool}, ${certs.length} certificate(s), ${leanFiles.length} lean files`);
