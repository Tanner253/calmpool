// Pull every successful transaction that touched the $USELESS Raydium CPMM pool between two UTC times, and
// keep what the replay needs: slot, position in the block, block time, the fee payer, and each pool vault's
// balance before and after (from the transaction's own pre/post token balances). Public mainnet data, read
// through our RPC (its address is never printed), 100 transactions a call, oldest first.
//   node tools/replay/pull.mjs <fromISO> <toISO> <out.json> [--pool P --vault-sol V --vault-coin V]   ($USELESS by default)
import { writeFileSync } from 'node:fs';
import { call } from './rpc.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const POOL = opt('--pool', 'Q2sPHPdUWFMg7M7wwrQKLrn619cAucfRsmhVJffodSp');
const VAULT_SOL = opt('--vault-sol', 'HgNPDD8bpbSrGyHegiCT5xrYxHTfwLfZydwGkjNCJRKA');
const VAULT_COIN = opt('--vault-coin', '9xsCiNwYQXM3ZeHFSVj9JQdP1vREJREpN23f6wvxA1ty');
const [from, to, out] = argv;
const t0 = Date.parse(from) / 1000, t1 = Date.parse(to) / 1000;

const res = [];
let paginationToken;
for (;;) {
  const r = await call('getTransactionsForAddress', [POOL, { transactionDetails: 'full', limit: 100, sortOrder: 'asc', maxSupportedTransactionVersion: 2, encoding: 'json', paginationToken, filters: { blockTime: { gte: t0, lt: t1 }, status: 'succeeded' } }]);
  for (const tx of r.data) {
    if (tx.meta.err) continue;
    const keys = [...tx.transaction.message.accountKeys, ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])];
    const bal = (list, v) => { const k = keys.indexOf(v); const e = (list || []).find((b) => b.accountIndex === k); return e ? e.uiTokenAmount.amount : null; };
    res.push({ sig: tx.transaction.signatures[0], slot: tx.slot, ix: tx.transactionIndex, time: tx.blockTime, signer: keys[0],
      solPre: bal(tx.meta.preTokenBalances, VAULT_SOL), solPost: bal(tx.meta.postTokenBalances, VAULT_SOL),
      coinPre: bal(tx.meta.preTokenBalances, VAULT_COIN), coinPost: bal(tx.meta.postTokenBalances, VAULT_COIN) });
  }
  process.stderr.write(`\rtransactions: ${res.length}, reached ${r.data.length ? new Date(r.data.at(-1).blockTime * 1000).toISOString() : '-'}   `);
  paginationToken = r.paginationToken;
  if (!paginationToken || !r.data.length) break;
}
res.sort((a, b) => a.slot - b.slot || a.ix - b.ix);
writeFileSync(out, JSON.stringify({ pool: POOL, from, to, pulledAt: new Date().toISOString(), txs: res }));
process.stderr.write(`\nwrote ${res.length} transactions\n`);
