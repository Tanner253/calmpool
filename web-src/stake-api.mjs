// GET /api/stake/summary: calm-stake as it stands on chain, read live (cached 30 s at the edge).
//   ?cluster=devnet|mainnet   default: mainnet once web/data/stake.json records a mainnet deployment, else devnet
//   ?wallet=<address>         also that wallet's open positions: amount, tier, unlock, claimable SOL, share
// The deployment record (program, config, vault, mint) comes from web/data/stake.json at build time; every
// number comes from the config and position accounts. RPC: mainnet CALM_INDEX_RPC_URL || CALM_RPC_URL,
// devnet CALM_STAKE_DEVNET_RPC_URL, else the cluster's public endpoint. The URL is never logged or returned.
import { PublicKey } from '@solana/web3.js';
import { decodeConfig, decodePosition, claimable, shareOf, POSITION_SIZE, configAddress, vaultAddress } from '../client/stake.mjs';

const RECORD = typeof __CALM_STAKE__ !== 'undefined' ? __CALM_STAKE__ : {};
const PUBLIC = { mainnet: 'https://api.mainnet-beta.solana.com', devnet: 'https://api.devnet.solana.com' };
const rpcUrl = (cluster) => (cluster === 'mainnet'
  ? (process.env.CALM_INDEX_RPC_URL || '').trim() || (process.env.CALM_RPC_URL || '').trim() || PUBLIC.mainnet
  : (process.env.CALM_STAKE_DEVNET_RPC_URL || '').trim() || PUBLIC.devnet);

export class StakeError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

async function rpc(cluster, method, params) {
  const r = await fetch(rpcUrl(cluster), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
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

export async function summary({ cluster, wallet = null, record = RECORD, now = Math.floor(Date.now() / 1000) }) {
  const dep = record[cluster];
  if (!dep) return { ok: true, cluster, deployed: false, message: `calm-stake is not deployed on ${cluster} yet` };
  const program = new PublicKey(dep.programId);
  const config = configAddress(program);
  const res = await rpc(cluster, 'getAccountInfo', [config.toBase58(), { encoding: 'base64', commitment: 'confirmed' }]);
  const base = { ok: true, cluster, testMint: cluster === 'devnet', program: program.toBase58(), config: config.toBase58() };
  if (!res?.value) return { ...base, deployed: false, message: 'the program has no config account yet (not initialized)' };
  if (res.value.owner !== program.toBase58()) throw new StakeError(502, 'state', 'the config account is not the program\'s');
  const c = decodeConfig(b64(res.value));
  if (!vaultAddress(c.mint, c.tokenProgram, program).equals(c.vault)) throw new StakeError(502, 'state', 'the vault is not the config\'s token account');
  const out = {
    ...base, deployed: true, slot: res.context?.slot ?? null,
    mint: c.mint.toBase58(), vault: c.vault.toBase58(), tokenProgram: c.tokenProgram.toBase58(), decimals: c.decimals, admin: c.admin.toBase58(),
    totalStaked: units(c.totalStaked, c.decimals), totalStakedRaw: c.totalStaked.toString(),
    weightedStake: units(c.totalWeighted, c.decimals), positions: Number(c.positions),
    fundedSol: sol(c.fundedTotal), claimedSol: sol(c.claimedTotal), unclaimedSol: sol(c.fundedTotal - c.claimedTotal),
    fundedLamports: c.fundedTotal.toString(), claimedLamports: c.claimedTotal.toString(),
    tiers: c.tiers.map((t) => ({ tier: t.tier, days: t.days, weight: t.weightBps / 10_000 })),
    deployTx: dep.deployTx ?? null, initTx: dep.initTx ?? null,
  };
  if (wallet) {
    const owner = walletKey(wallet);
    const accs = await rpc(cluster, 'getProgramAccounts', [program.toBase58(), { encoding: 'base64', commitment: 'confirmed', filters: [{ dataSize: POSITION_SIZE }, { memcmp: { offset: 8, bytes: owner.toBase58() } }] }]);
    const list = (accs || []).map(({ pubkey, account }) => {
      const p = decodePosition(b64(account));
      if (!p.owner.equals(owner)) return null;
      const due = claimable(c, p);
      return {
        position: pubkey, id: p.id.toString(), amount: units(p.amount, c.decimals), amountRaw: p.amount.toString(),
        tier: p.tier, days: Math.round((p.unlock - p.start) / 86_400), weight: p.weightBps / 10_000,
        start: new Date(p.start * 1000).toISOString(), unlock: new Date(p.unlock * 1000).toISOString(), unlocked: now >= p.unlock,
        claimableSol: sol(due), claimableLamports: due.toString(), claimedSol: sol(p.claimed), share: shareOf(c, p),
      };
    }).filter(Boolean).sort((a, b) => a.unlock.localeCompare(b.unlock));
    const due = list.reduce((s, p) => s + BigInt(p.claimableLamports), 0n);
    out.wallet = { address: owner.toBase58(), positions: list, staked: units(list.reduce((s, p) => s + BigInt(p.amountRaw), 0n), c.decimals), claimableSol: sol(due), share: list.reduce((s, p) => s + p.share, 0) };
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
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(405, { ok: false, error: 'method', message: 'GET only' }); }
    const url = new URL(req.url || '/', 'http://x');
    const cluster = pickCluster(url.searchParams.get('cluster'));
    const wallet = url.searchParams.get('wallet');
    const body = await summary({ cluster, wallet: wallet || null });
    // a wallet's view changes when it signs, so it is cached briefly; the pool's own numbers 30 s
    return send(200, body, wallet ? 'public, s-maxage=5, stale-while-revalidate=10' : 'public, s-maxage=30, stale-while-revalidate=60');
  } catch (e) {
    if (e instanceof StakeError) return send(e.status, { ok: false, error: e.code, message: e.message });
    console.error('stake:', e?.message);
    return send(500, { ok: false, error: 'internal', message: 'stake summary failed' });
  }
}
