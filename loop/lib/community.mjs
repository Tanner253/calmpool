// "Beat the AI" in the loop: the arena's eligible rules join the search, and a shipped one is recorded.
//   communitySeeds   before a search: the current round's eligible rules (signed by a wallet holding the
//                    minimum, clearing the bar against the live rule), while that round's champion is
//                    the live rule; each holder's $calm re-read on chain; best held-out first, at most
//                    SEEDS_MAX. They enter the search's first population like any seed: if the search picks
//                    one exactly, it goes through the same held-out gate, certificate, WOTS+ signature and
//                    timelock as every version.
//   recordWinner     after an activation whose rule was a community rule: the bounty's winners list
//                    (challenge/mainnet/bounty.json), with payoutTx null until the owner pays by hand and
//                    records it with tools/calm-bounty.mjs.
// Mainnet only. Never stops the loop: the caller logs any error and goes on.
import { PublicKey } from '@solana/web3.js';
import { challengeStore } from './challenge-round.mjs';
import { MINT, DEFAULTS, SEEDS_MAX, BK, shortWallet } from '../../web-src/bounty-core.mjs';
import * as G from '../../engine/genome.mjs';

const K = BK('mainnet');

export async function bountyConfig(store) {
  const v = await store.get(K.config, { fresh: true }).catch(() => null);
  return { wallet: null, winners: [], ...v, minHold: Number.isFinite(v?.minHold) ? v.minHold : DEFAULTS.minHold };
}

/** Whole $calm a wallet holds now, over every token account of the mint. */
export async function heldNow(conn, wallet) {
  const r = await conn.getParsedTokenAccountsByOwner(new PublicKey(wallet), { mint: new PublicKey(MINT) }, 'confirmed');
  let units = 0n, decimals = 6;
  for (const a of r.value) { const t = a.account.data.parsed?.info?.tokenAmount; if (t?.amount != null) { units += BigInt(t.amount); decimals = t.decimals ?? decimals; } }
  return Number(units) / 10 ** decimals;
}

export async function communitySeeds({ conn, liveVersion, log = () => {}, store = null }) {
  const st = store || (await challengeStore());
  const cur = await st.get('challenge/mainnet/current.json', { fresh: true }).catch(() => null);
  if (!cur?.id) return [];
  if (cur.champion?.version !== liveVersion) { log(`community: the arena's round is against v${cur.champion?.version}, not live v${liveVersion}; no community rules this run`); return []; }
  const list = (await st.get(K.eligible(cur.id), { fresh: true }).catch(() => null)) || [];
  if (!list.length) return [];
  const { minHold } = await bountyConfig(st);
  const out = [];
  for (const e of [...list].sort((a, b) => b.heldOut - a.heldOut)) {
    if (out.length >= SEEDS_MAX) break;
    if (!/^[0-9a-f]{160}$/.test(e.rule || '') || G.hexOf(G.ofHex(e.rule)) !== e.rule) { log(`community: rule ${e.hash} does not read back as itself; left out`); continue; }
    let held;
    try { held = await heldNow(conn, e.wallet); } catch (err) { log(`community: could not read ${shortWallet(e.wallet)}'s $calm (${err.message.split('\n')[0]}); its rule waits for the next run`); continue; }
    if (held < minHold) { log(`community: ${shortWallet(e.wallet)} now holds ${held} $calm, under ${minHold}; its rule ${e.hash} sits this run out`); continue; }
    out.push({ hex: e.rule, wallet: e.wallet, name: e.name ?? null, hash: e.hash, round: cur.id, heldOut: e.heldOut, held });
  }
  if (out.length) log(`community: ${out.length} eligible rule(s) from round ${cur.id} join the search (${out.map((s) => `${s.hash} by ${shortWallet(s.wallet)}`).join(', ')})`);
  return out;
}

export async function recordWinner({ version, gen, author, activateTx, store = null }) {
  const st = store || (await challengeStore());
  const b = await bountyConfig(st);
  if (b.winners.some((w) => w.version === version)) return false;
  b.winners.push({ version, gen, wallet: author.wallet, name: author.name ?? null, hash: author.hash, round: author.round, shippedAt: new Date().toISOString(), activateTx: activateTx ?? null, payoutTx: null, payoutSol: null, paidAt: null });
  await st.put(K.config, { wallet: b.wallet, minHold: b.minHold, winners: b.winners, updated: new Date().toISOString() });
  return true;
}
