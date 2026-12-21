// The "beat the AI" bounty's settings and payouts (challenge/mainnet/bounty.json, which /api/gt/bounty
// serves and the loop adds winners to). No key is involved anywhere: the owner pays from his own wallet,
// then records the payment's transaction here, which is checked on chain first.
//   node tools/calm-bounty.mjs show
//   node tools/calm-bounty.mjs wallet <address>        the public address the bounty is paid from
//   node tools/calm-bounty.mjs min-hold <whole calm>   the $calm a wallet must hold to be eligible (default 100000)
//   node tools/calm-bounty.mjs paid <version> <tx>     record a winner's payout (checks the tx moved SOL to the winner)
process.env.EIDOS_CLUSTER ||= 'mainnet';
const { challengeStore } = await import('../loop/lib/challenge-round.mjs');
const { bountyConfig } = await import('../loop/lib/community.mjs');
const { BK, wallet32 } = await import('../web-src/bounty-core.mjs');

const K = BK('mainnet');
const [cmd, a, b] = process.argv.slice(2);
const die = (m) => { console.error(`calm-bounty: ${m}`); process.exit(1); };
const store = await challengeStore();
if (store.kind !== 'blob' && !process.env.CALM_TREE_DIR) die('no Blob token (calm/.env BLOB_READ_WRITE_TOKEN): the API reads the bounty from Vercel Blob');
const cfg = await bountyConfig(store);
const save = async (next) => { await store.put(K.config, { wallet: next.wallet, minHold: next.minHold, winners: next.winners, updated: new Date().toISOString() }); };
const show = (c) => {
  console.log(`bounty wallet: ${c.wallet ?? '(not set)'}`);
  console.log(`minimum hold:  ${c.minHold.toLocaleString('en-US')} $calm; bar: the live rule's held-out score + 1 bps/day`);
  if (!c.winners.length) console.log('winners: none yet');
  for (const w of c.winners) console.log(`v${w.version}  ${w.wallet}  ${w.payoutTx ? `paid ${w.payoutSol ?? '?'} SOL in ${w.payoutTx}` : 'not paid yet'}`);
};

if (!cmd || cmd === 'show') { show(cfg); process.exit(0); }
if (cmd === 'wallet') {
  if (!a || !wallet32(a)) die('give a Solana address (base58)');
  await save({ ...cfg, wallet: a });
  show({ ...cfg, wallet: a });
} else if (cmd === 'min-hold') {
  const n = Number(a);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) die('give a whole number of $calm, e.g. 100000');
  await save({ ...cfg, minHold: Math.round(n) });
  show({ ...cfg, minHold: Math.round(n) });
} else if (cmd === 'paid') {
  const version = Number(a);
  const w = cfg.winners.find((x) => x.version === version);
  if (!w) die(`no winner for version ${a} (winners: ${cfg.winners.map((x) => `v${x.version}`).join(', ') || 'none'})`);
  if (!b || !/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(b)) die('give the payment transaction signature');
  // the transaction, from chain: confirmed, successful, and SOL into the winner's wallet
  const { connection } = await import('../loop/lib/chain.mjs');
  const tx = await connection('mainnet').getParsedTransaction(b, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  if (!tx) die('transaction not found (or not confirmed yet): try again in a minute');
  if (tx.meta?.err) die('that transaction failed on chain');
  const keys = tx.transaction.message.accountKeys.map((k) => (k.pubkey?.toBase58 ? k.pubkey.toBase58() : String(k.pubkey ?? k)));
  const i = keys.indexOf(w.wallet);
  if (i < 0) die(`the transaction does not touch the winner's wallet ${w.wallet}`);
  const sol = (tx.meta.postBalances[i] - tx.meta.preBalances[i]) / 1e9;
  if (!(sol > 0)) die(`the winner's wallet gained no SOL in that transaction (${sol})`);
  if (cfg.wallet && !keys.includes(cfg.wallet)) console.log(`note: the bounty wallet ${cfg.wallet} is not in that transaction (paid from another wallet)`);
  Object.assign(w, { payoutTx: b, payoutSol: +sol.toFixed(9), paidAt: new Date((tx.blockTime ?? Date.now() / 1000) * 1000).toISOString() });
  await save(cfg);
  console.log(`recorded: v${version} paid ${w.payoutSol} SOL to ${w.wallet} in ${b}`);
} else die(`unknown command ${cmd}: show | wallet <address> | min-hold <n> | paid <version> <tx>`);
