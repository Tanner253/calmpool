// Open an Eidos pool for another coin: print the exact init_pool for the owner to sign. Sends nothing.
//
//   node tools/pool-open.mjs <mint> [--symbol SYM] [--name "Name"] [--market <pool address>] [--no-register]
//
// Uses the network in data/site-cluster.txt (or EIDOS_CLUSTER). The pool pairs the coin with SOL and
// starts from the $EIDOS pool's live genome and its certificate, with the same timelock; the loop's key
// is its genome authority. init_pool must be signed by the program's upgrade authority (the owner).
// The pool is added to data/pools.<cluster>.json; once the owner's transaction lands, the loop publishes
// its generation 0 and evolves it in its idle time (loop/lib/multipool.mjs). --market fixes the market
// its generations replay (default: the coin's deepest pool on GeckoTerminal, looked up each generation).
import { connection, deployment, cluster } from '../loop/lib/chain.mjs';
import { plan } from '../loop/lib/pool-plan.mjs';
import { addToRegistry, registry } from '../loop/lib/multipool.mjs';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const FLAGS = ['--symbol', '--name', '--market'];
const mint = args.find((a, i) => !a.startsWith('--') && !(i > 0 && FLAGS.includes(args[i - 1])));
if (!mint) { console.error('usage: node tools/pool-open.mjs <mint> [--symbol SYM] [--name "Name"] [--market <pool address>]'); process.exit(2); }

const c = cluster();
const dep = deployment(c);
if (!dep) throw new Error(`no $EIDOS deployment for ${c}`);
const conn = connection(c);
const p = await plan(conn, dep, mint);

let symbol = opt('--symbol'), name = opt('--name');
if (!symbol && c === 'mainnet') {
  try {
    const j = await (await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}`, { headers: { accept: 'application/json' } })).json();
    symbol = j?.data?.attributes?.symbol; name ??= j?.data?.attributes?.name;
  } catch { /* leave it unnamed */ }
}
const prior = registry(c).find((e) => e.pool === p.entry.pool);
const entry = { ...prior, ...p.entry, symbol: symbol || prior?.symbol || null, name: name || prior?.name || null, market: opt('--market') ? { address: opt('--market') } : prior?.market ?? null, plannedAt: prior?.plannedAt || new Date().toISOString() };
if (!args.includes('--no-register')) addToRegistry(entry, c);

const ix = p.ix;
const roles = ['creator: upgrade authority, signs and pays rent', 'genome authority: the loop key', 'pool', 'coin mint', 'SOL mint', "pool's coin vault", "pool's SOL vault", 'pool-share mint', 'SPL Token program', 'System program', "program's programdata (proves the upgrade authority)", 'Token-2022 program'];
const out = [];
out.push(`Eidos pool for ${entry.symbol ? `$${entry.symbol}` : 'this coin'} on ${c}${p.exists ? ' (ALREADY OPEN: nothing to sign)' : ''}`);
out.push(`  pool         ${entry.pool}`);
out.push(`  coin         ${entry.mint} (${entry.decimalsA} dp, ${entry.tokenProgramA.startsWith('Tokenz') ? 'Token-2022' : 'SPL Token'})`);
out.push(`  paired with  ${entry.mintB} (${entry.symbolB})`);
out.push(`  timelock     ${entry.timelockSlots} slots, the same as the $EIDOS pool`);
out.push(`  genome       ${entry.seed.genome}  (the $EIDOS pool's live generation ${entry.seed.gen})`);
out.push(`  certificate  ${entry.seed.cert}  (${entry.seed.certPath})`);
out.push(`  authority    ${p.authority.toBase58()} (the loop's key: it proposes and activates, after the timelock)`);
out.push(`  signer       ${p.creator.toBase58()} (the program's upgrade authority; pays about 0.01 SOL of rent)`);
out.push('');
out.push(`init_pool  program ${ix.programId.toBase58()}`);
ix.keys.forEach((k, i) => out.push(`  ${String(i).padStart(2)} ${k.pubkey.toBase58().padEnd(44)} ${k.isSigner ? 'signer' : '      '} ${k.isWritable ? 'writable' : 'readonly'}  ${roles[i] || ''}`));
out.push(`  data (hex)    ${Buffer.from(ix.data).toString('hex')}`);
out.push(`  data (base64) ${Buffer.from(ix.data).toString('base64')}`);
out.push('  (tag 0 · timelock u64 LE · genome 80 bytes · certificate SHA-256 32 bytes; add a 400,000 compute-unit limit)');
out.push('');
out.push(args.includes('--no-register') ? 'Not registered (--no-register).' : `Registered in data/pools.${c}.json. Once this lands, the loop publishes generation 0 and evolves the pool in its idle time.`);
out.push('This script sent nothing.');
console.log(out.join('\n'));
