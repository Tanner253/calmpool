// GET /api/stake/summary: calm-stake as it stands on chain, read live (cached 30 s at the edge).
//   ?cluster=devnet|mainnet   default: mainnet once web/data/stake.json records a mainnet deployment, else devnet
//   ?wallet=<address>         also that wallet's open positions: amount, tier, unlock, claimable SOL, share
// POST accepts a JSON object with just the public wallet address. This keeps
// user lookups out of URLs. Both methods are read-only and never cache wallets.
// The deployment record (program, config, vault, mint) comes from web/data/stake.json at build time; every
// number comes from the config and position accounts. RPC: mainnet CALM_INDEX_RPC_URL || CALM_RPC_URL,
// devnet CALM_STAKE_DEVNET_RPC_URL, else the cluster's public endpoint. The URL is never logged or returned.
import { PublicKey } from '@solana/web3.js';
import { decodeConfig, decodePosition, claimable, shareOf, POSITION_SIZE, configAddress, positionAddress, vaultAddress } from '../client/stake.mjs';

const RECORD = typeof __CALM_STAKE__ !== 'undefined' ? __CALM_STAKE__ : {};
const PUBLIC = { mainnet: 'https://api.mainnet-beta.solana.com', devnet: 'https://api.devnet.solana.com' };
const rpcUrl = (cluster) => (cluster === 'mainnet'
  ? (process.env.CALM_INDEX_RPC_URL || '').trim() || (process.env.CALM_RPC_URL || '').trim() || PUBLIC.mainnet
  : (process.env.CALM_STAKE_DEVNET_RPC_URL || '').trim() || (process.env.CALM_DEVNET_RPC_URL || '').trim() || PUBLIC.devnet);

export class StakeError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

async function rpc(cluster, method, params) {
  const r = await fetch(rpcUrl(cluster), { method: 'POST', signal: AbortSignal.timeout(7000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (!r.ok) throw new StakeError(502, 'rpc', `chain read failed (${r.status})`);
  const j = await r.json();
  if (j.error) throw new StakeError(502, 'rpc', `chain read failed (${j.error.code})`);
  return j.result;
}
const b64 = (acc) => Buffer.from(acc.data[0], 'base64');

/** "1234.5" from base units, exact (no float). */
export function units(raw, decimals) {
  const n = BigInt(raw), d = 10n ** BigInt(decimals);
  const frac = (n % d).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${n / d}.${frac}` : `${n / d}`;
}
const sol = (lamports) => units(lamports, 9);

export function pickCluster(q, record = RECORD) {
  if (q != null && q !== '') {
    if (q !== 'mainnet' && q !== 'devnet') throw new StakeError(400, 'cluster', 'cluster must be mainnet or devnet');
    return q;
  }
  return record.mainnet ? 'mainnet' : 'devnet';
}

export function walletKey(w) {
  try { const k = new PublicKey(String(w)); if (k.toBase58() !== String(w)) throw 0; return k; }
  catch { throw new StakeError(400, 'wallet', 'wallet must be a base58 Solana address'); }
}

export async function summary({ cluster, wallet = null, record = RECORD, now = null }) {
  const dep = record[cluster];
  if (!dep) return { ok: true, cluster, deployed: false, message: `calm-stake is not deployed on ${cluster} yet` };
  const program = new PublicKey(dep.programId);
  const config = configAddress(program);
  const owner = wallet ? walletKey(wallet) : null;
  // Read the positions first. A later config snapshot cannot be behind a
  // newly created position or a claim recorded in that position's debt.
  const found = owner ? await rpc(cluster, 'getProgramAccounts', [program.toBase58(), {
    withContext: true, encoding: 'base64', commitment: 'confirmed',
    filters: [{ dataSize: POSITION_SIZE }, { memcmp: { offset: 8, bytes: owner.toBase58() } }],
  }]) : [];
  const accs = Array.isArray(found) ? found : found?.value;
  if (!Array.isArray(accs)) throw new StakeError(502, 'state', 'could not read positions');
  const opts = { encoding: 'base64', commitment: 'confirmed', minContextSlot: found.context?.slot };
  const [res, clock] = await Promise.all([
    rpc(cluster, 'getAccountInfo', [config.toBase58(), opts]),
    accs.length && now == null ? rpc(cluster, 'getAccountInfo', ['SysvarC1ock11111111111111111111111111111111', opts]) : null,
  ]);
  if (accs.length && now == null) {
    if (!clock?.value || b64(clock.value).length < 40) throw new StakeError(502, 'clock', 'could not read the network clock');
    now = Number(b64(clock.value).readBigInt64LE(32));
  }
  const base = { ok: true, cluster, testMint: cluster === 'devnet', program: program.toBase58(), config: config.toBase58() };
  if (!res?.value) return { ...base, deployed: false, message: 'the program has no config account yet (not initialized)' };
  if (res.value.owner !== program.toBase58()) throw new StakeError(502, 'state', 'the config account is not the program\'s');
  const c = decodeConfig(b64(res.value));
  if ((dep.config && dep.config !== config.toBase58()) || (dep.mint && dep.mint !== c.mint.toBase58()) ||
      (dep.vault && dep.vault !== c.vault.toBase58()) || (dep.tokenProgram && dep.tokenProgram !== c.tokenProgram.toBase58())) {
    throw new StakeError(502, 'state', 'the staking accounts do not match this deployment');
  }
  if (!vaultAddress(c.mint, c.tokenProgram, program).equals(c.vault)) throw new StakeError(502, 'state', 'the vault is not the config\'s token account');
  const out = {
    ...base, deployed: true, slot: res.context?.slot ?? null,
    mint: c.mint.toBase58(), vault: c.vault.toBase58(), tokenProgram: c.tokenProgram.toBase58(), decimals: c.decimals, admin: c.admin.toBase58(),
    totalStaked: units(c.totalStaked, c.decimals), totalStakedRaw: c.totalStaked.toString(),
    weightedStake: units(c.totalWeighted, c.decimals), weightedStakeRaw: c.totalWeighted.toString(), positions: Number(c.positions),
    fundedSol: sol(c.fundedTotal), claimedSol: sol(c.claimedTotal), unclaimedSol: sol(c.fundedTotal - c.claimedTotal),
    fundedLamports: c.fundedTotal.toString(), claimedLamports: c.claimedTotal.toString(),
    tiers: c.tiers.map((t) => ({ tier: t.tier, days: t.days, weight: t.weightBps / 10_000 })),
    deployTx: dep.deployTx ?? null, initTx: dep.initTx ?? null,
    upgradeTx: dep.upgradeTx ?? null, programSha256: dep.programSha256 ?? null,
  };
  if (wallet) {
    const list = accs.map(({ pubkey, account }) => {
      const p = decodePosition(b64(account));
      if (account.owner !== program.toBase58() || !p.owner.equals(owner) || pubkey !== positionAddress(owner, p.id, program).toBase58()) {
        throw new StakeError(502, 'state', 'could not verify a stake position');
      }
      const due = claimable(c, p);
      return {
        position: pubkey, id: p.id.toString(), amount: units(p.amount, c.decimals), amountRaw: p.amount.toString(),
        tier: p.tier, days: Math.round((p.unlock - p.start) / 86_400), weight: p.weightBps / 10_000, weightedRaw: p.weighted.toString(),
        start: new Date(p.start * 1000).toISOString(), unlock: new Date(p.unlock * 1000).toISOString(), unlocked: now >= p.unlock,
        claimableSol: sol(due), claimableLamports: due.toString(), claimedSol: sol(p.claimed), share: shareOf(c, p),
      };
    }).filter(Boolean).sort((a, b) => a.unlock.localeCompare(b.unlock));
    const accrued = list.reduce((s, p) => s + BigInt(p.claimableLamports), 0n);
    const remaining = c.fundedTotal - c.claimedTotal;
    const due = accrued > remaining ? remaining : accrued;
    const weighted = list.reduce((s, p) => s + BigInt(p.weightedRaw), 0n);
    out.wallet = { address: owner.toBase58(), positions: list, staked: units(list.reduce((s, p) => s + BigInt(p.amountRaw), 0n), c.decimals),
      weightedRaw: weighted.toString(), claimableSol: sol(due), share: shareOf(c, { weighted }) };
    if (now != null) out.chainTime = new Date(now * 1000).toISOString();
  }
  out.updatedAt = new Date().toISOString();
  return out;
}

export default async function handler(req, res) {
  const send = (code, body, cache = 'no-store') => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cache);
    res.end(JSON.stringify(body));
  };
  try {
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      return send(405, { ok: false, error: 'method', message: 'GET or POST only' });
    }
    const url = new URL(req.url || '/', 'http://x');
    const cluster = pickCluster(url.searchParams.get('cluster'));
    let wallet = url.searchParams.get('wallet');
    if (req.method === 'POST') {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')) {
        return send(415, { ok: false, error: 'type' });
      }
      if (wallet !== null || Number(req.headers?.['content-length']) > 256) return send(400, { ok: false, error: 'wallet' });
      let value = req.body;
      if (Buffer.isBuffer(value)) value = value.toString('utf8');
      if (typeof value === 'string' && value.length <= 256) {
        try { value = JSON.parse(value); } catch { value = null; }
      }
      if (typeof value?.wallet !== 'string' || value.wallet.length > 44 || Object.keys(value).length !== 1) {
        return send(400, { ok: false, error: 'wallet' });
      }
      wallet = walletKey(value.wallet).toBase58();
    }
    const body = await summary({ cluster, wallet: wallet || null });
    return send(200, body, wallet ? 'private, no-store' : 'public, s-maxage=30, stale-while-revalidate=60');
  } catch (e) {
    if (e instanceof StakeError) return send(e.status, { ok: false, error: e.code, message: e.message });
    console.error('stake summary:', e?.name || 'chain read failed');
    return send(500, { ok: false, error: 'internal', message: 'stake summary failed' });
  }
}
