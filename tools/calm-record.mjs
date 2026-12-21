// After the launch console: check the pool on chain against the console's record, complete the record
// (coin symbol and supply; on mainnet, the pump.fun curve the chart reads) and publish it to the site.
//   node tools/calm-record.mjs <devnet|mainnet> [--from data/deployment.<net>.<pool8>.json] [--symbol CALM]
//        [--holder-rewards on|off] [--date YYYY-MM-DD] [--upgrade "<site text>"] [--upgrade-tx <explorer link>]
//        [--lp "<site text>"] [--lp-tx <explorer link>] [--team <address>]
// --holder-rewards: whether the coin launched with pump.fun's holder rewards on (the mission says so only
// when on). --date and the --upgrade/--lp pairs: the owner's RUNBOOK 5b choices, in the 5b tables' words,
// shown in every upgrade and LP slot on the site. Each value, once given, is kept by later runs; run it
// again after a 5b transaction or the coin's graduation (read from chain here) and redeploy.
// --team: the wallet that holds the team's pool shares (the site shows its share, read live); by default the
// wallet that signed the seed deposit (depositTx), kept by later runs.
// Reads data/deployment.<net>.json (the console saves it), or --from: a record the console saved next
// to an older pool's, which then becomes the loop's record (the older one is kept under its pool's name).
// Writes data/deployment.<net>.json (the loop's) and web/data/deployment.json (devnet) or
// web/data/deployment.mainnet.json, then rebuilds the site for that network (tools/calm-web-build.mjs:
// the pages carry the record and the X link, CALM_X_URL, from build time; the functions read it too).
// Then deploy the site. Records hold addresses and signatures only, never keys.
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const net = process.argv[2];
if (net !== 'devnet' && net !== 'mainnet') { console.error('usage: node tools/calm-record.mjs <devnet|mainnet> [--from <file>] [--symbol CALM]'); process.exit(2); }
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : null);
process.env.EIDOS_CLUSTER = net;
const { connection } = await import('../loop/lib/chain.mjs');
const { PublicKey } = await import('@solana/web3.js');
const { decodePool } = await import('../client/state.mjs');
const { PDA, PUMP_PROGRAM_ID, curveState } = await import('../client/pumpcurve.mjs');
const { AMM_PDA } = await import('../client/pumpswap.mjs');
const { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } = await import('../client/eidos.mjs');
const { spawnSync } = await import('node:child_process');

const loopFile = join(ROOT, 'data', `deployment.${net}.json`);
const from = arg('--from') ? join(ROOT, arg('--from')) : loopFile;
if (!existsSync(from)) { console.error(`no record at ${from.slice(ROOT.length + 1)}: finish the launch console first (its last step saves it)`); process.exit(1); }
const rec = JSON.parse(readFileSync(from, 'utf8'));
const fail = (m) => { console.error(`record check failed: ${m}`); process.exit(1); };
if (rec.cluster !== net) fail(`the record is for ${rec.cluster}, not ${net}`);

const conn = connection();
const WSOL = 'So11111111111111111111111111111111111111112';
const [prog, poolAcc] = await Promise.all([conn.getAccountInfo(new PublicKey(rec.programId), 'confirmed'), conn.getAccountInfo(new PublicKey(rec.pool), 'confirmed')]);
if (!prog?.executable) fail(`program ${rec.programId} is not deployed on ${net}`);
if (!poolAcc || !poolAcc.owner.equals(new PublicKey(rec.programId))) fail(`pool ${rec.pool} is missing or not owned by the program`);
const p = decodePool(poolAcc.data);
for (const k of ['authority', 'mintA', 'mintB', 'vaultA', 'vaultB', 'lpMint']) if (String(p[k]?.toBase58?.() ?? p[k]) !== rec[k]) fail(`${k} on chain is ${p[k]}, the record says ${rec[k]}`);
if (rec.timelockSlots != null && Number(p.timelock) !== Number(rec.timelockSlots)) fail(`the waiting period on chain is ${p.timelock} slots, the record says ${rec.timelockSlots}`);
// each side's token program (SPL Token or Token-2022): the mint's owner, the vault's owner and the record
// must agree, and each vault must hold its own mint, or the site would build swaps the program refuses
{
  const [mA, mB, vA, vB] = await conn.getMultipleAccountsInfo(['mintA', 'mintB', 'vaultA', 'vaultB'].map((k) => new PublicKey(rec[k])), 'confirmed');
  for (const [side, m, v] of [['A', mA, vA], ['B', mB, vB]]) {
    const progRec = rec[`tokenProgram${side}`] || TOKEN_PROGRAM_ID.toBase58();
    if (!m || !v) fail(`mint${side} or vault${side} is missing on chain`);
    if (m.owner.toBase58() !== progRec) fail(`mint${side} is owned by ${m.owner.toBase58()}, the record says token program ${progRec}`);
    if (v.owner.toBase58() !== progRec) fail(`vault${side} is owned by ${v.owner.toBase58()}, not ${progRec}`);
    if (new PublicKey(v.data.subarray(0, 32)).toBase58() !== rec[`mint${side}`]) fail(`vault${side} does not hold mint${side}`);
  }
  console.log(`  token programs: coin ${rec.tokenProgramA === TOKEN_2022_PROGRAM_ID.toBase58() ? 'Token-2022' : 'SPL Token'}, other side ${rec.tokenProgramB === TOKEN_2022_PROGRAM_ID.toBase58() ? 'Token-2022' : 'SPL Token'}; mints and vaults agree`);
}

const supply = await conn.getTokenSupply(new PublicKey(rec.mintA), 'confirmed');
const out = {
  ...rec,
  symbolA: arg('--symbol') || rec.symbolA || 'CALM',
  symbolB: rec.mintB === WSOL ? 'SOL' : rec.symbolB || null,
  supplyA: supply.value.amount,
  timelockSlots: Number(p.timelock),
};
// the coin's pump.fun bonding curve, when there is one (the chart shows its price until graduation)
const mint = new PublicKey(rec.mintA);
const curve = PDA.curve(mint);
const curveAcc = await conn.getAccountInfo(curve, 'confirmed');
if (curveAcc && curveAcc.owner.equals(PUMP_PROGRAM_ID)) {
  // ammPool: the coin's canonical PumpSwap pool, where it trades once the curve graduates (the pump price
  // series in /api/gt/pump reads it then)
  out.pump = { curve: curve.toBase58(), curveAtas: [PDA.curveAta(mint, TOKEN_2022_PROGRAM_ID).toBase58(), PDA.curveAta(mint, TOKEN_PROGRAM_ID).toBase58()], coinSide: 'A', ammPool: AMM_PDA.canonicalPool(mint).toBase58() };
  try {
    const glob = await conn.getAccountInfo(PDA.global(), 'confirmed');
    out.graduated = Boolean(glob && curveState({ globalData: glob.data, curveData: curveAcc.data }).curve.complete);
  } catch (e) { fail(`the pump.fun curve did not decode: ${e.message}`); }
} else { delete out.pump; delete out.graduated; }

// the team's wallet: --team, else the one kept from before, else the seed deposit's signer
if (arg('--team')) { try { out.teamWallet = new PublicKey(arg('--team')).toBase58(); } catch { fail('--team is not an address'); } }
else if (!out.teamWallet && rec.depositTx) {
  const dtx = await conn.getTransaction(rec.depositTx, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  const keys = dtx?.transaction?.message?.staticAccountKeys || dtx?.transaction?.message?.accountKeys;
  if (keys?.[0]) out.teamWallet = keys[0].toBase58();
}

// the owner's launch facts, kept from the last run unless given again
const prevWeb = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'web', 'data', net === 'mainnet' ? 'deployment.mainnet.json' : 'deployment.json'), 'utf8')); } catch { return {}; } })();
const prev = prevWeb.pool === out.pool ? prevWeb : {};
const hr = arg('--holder-rewards');
if (hr != null && hr !== 'on' && hr !== 'off') fail('--holder-rewards is on or off');
if (hr != null) out.holderRewards = hr === 'on';
else if (rec.holderRewards == null && prev.holderRewards != null) out.holderRewards = prev.holderRewards;
if (net === 'mainnet') {
  const text = (k) => { const v = arg(k); if (v != null && (v.length > 200 || /[<>]/.test(v))) fail(`${k}: plain text, at most 200 characters`); return v; };
  const link = (k) => { const v = arg(k); if (v != null && v !== '' && !/^https:\/\/(explorer\.solana\.com|solscan\.io)\/(tx|address|account|token)\/[1-9A-HJ-NP-Za-km-z]{32,90}(\?[\w=&-]*)?$/.test(v)) fail(`${k}: an explorer.solana.com or solscan.io link`); return v; };
  const date = arg('--date');
  if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('--date is YYYY-MM-DD');
  const was = rec.launch || prev.launch || {};
  const pick = (v, old) => (v == null ? old ?? null : v || null);
  out.launch = {
    date: pick(date, was.date),
    upgrade: pick(text('--upgrade'), was.upgrade),
    lp: pick(text('--lp'), was.lp),
    links: { upgrade: pick(link('--upgrade-tx'), was.links?.upgrade), lp: pick(link('--lp-tx'), was.links?.lp) },
  };
}

// --check: the on-chain checks only (the lock gate); nothing is written and the site is not rebuilt
if (process.argv.includes('--check')) {
  console.log(`${net}: pool ${out.pool} on program ${out.programId} checked on chain (check only: nothing written, site not rebuilt)`);
  console.log(`  coin ${out.symbolA} ${out.mintA} (supply ${out.supplyA}), waiting period ${out.timelockSlots} slots${out.pump ? `, pump.fun curve found${out.graduated ? ' (graduated)' : ''}` : ', no pump.fun curve'}; team wallet ${out.teamWallet ?? '-'}`);
  process.exit(0);
}
// the loop's record: a different pool's record already there is kept under that pool's name
if (from !== loopFile && existsSync(loopFile)) {
  const old = JSON.parse(readFileSync(loopFile, 'utf8'));
  if (old.pool !== out.pool) renameSync(loopFile, join(ROOT, 'data', `deployment.${net}.${old.pool.slice(0, 8)}.json`));
}
writeFileSync(loopFile, JSON.stringify(out, null, 1));
// the loop service follows data/site-cluster.txt (tools/loop-service.ps1, loop/lib/net.mjs): on mainnet the
// loop, the fee search and the tree must move there with the site
if (net === 'mainnet') { mkdirSync(join(ROOT, 'data'), { recursive: true }); writeFileSync(join(ROOT, 'data', 'site-cluster.txt'), 'mainnet\n'); }
const webFile = join(ROOT, 'web', 'data', net === 'mainnet' ? 'deployment.mainnet.json' : 'deployment.json');
writeFileSync(webFile, JSON.stringify(out, null, 1));
const build = spawnSync(process.execPath, [join(ROOT, 'tools', 'calm-web-build.mjs')], { cwd: ROOT, env: { ...process.env, CALM_CLUSTER: net }, encoding: 'utf8' });
if (build.status !== 0) { console.error(`the site build failed:\n${(build.stderr || build.stdout || '').slice(-1500)}`); process.exit(1); }
console.log(`${net}: pool ${out.pool} on program ${out.programId} checked on chain`);
console.log(`  coin ${out.symbolA} ${out.mintA} (supply ${out.supplyA}), waiting period ${out.timelockSlots} slots${out.pump ? `, pump.fun curve found${out.graduated ? ' (graduated)' : ''}` : ', no pump.fun curve'}; holder rewards ${out.holderRewards == null ? 'not given (--holder-rewards on|off)' : out.holderRewards ? 'on' : 'off'}`);
if (out.launch) console.log(`  launch: date ${out.launch.date ?? '-'}; upgrade ${out.launch.upgrade ? `"${out.launch.upgrade}"` : '- (RUNBOOK 5b)'}; lp ${out.launch.lp ? `"${out.launch.lp}"` : '- (RUNBOOK 5b)'}`);
console.log(`  wrote data/deployment.${net}.json${net === 'mainnet' ? ', data/site-cluster.txt (mainnet)' : ''} and ${webFile.slice(ROOT.length + 1)}; site rebuilt for ${net}${process.env.CALM_X_URL ? ' with the X link' : ' (no X link yet: set CALM_X_URL and run again once the account exists)'}. Next: deploy the site.`);
