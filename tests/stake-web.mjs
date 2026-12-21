// /stake, the public devnet staking preview: the page is linked and says what it is, and the transaction
// half signs only what it built (compute limit + calm-stake's stake, claim or unstake, + an idempotent
// account create on unstake), on devnet, with no APR claim anywhere. Run: node tests/stake-web.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
let fails = 0;
const check = (ok, what) => { if (!ok) { fails++; console.log(`  FAIL ${what}`); } };
const strip = (s) => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

// the page
const html = readFileSync(join(WEB, 'stake.html'), 'utf8');
check(!/name="robots"/.test(html), 'stake.html: public, so no noindex');
check(/<span class="sk-badge">devnet preview · test tokens only<\/span>/.test(html), 'stake.html: labelled "devnet preview · test tokens only"');
check(html.includes('id="stake-app"') && html.includes('/assets/page.js'), 'stake.html: mounts the panel through page.js');
check(html.includes('<a href="/stake" aria-current="page">staking</a>'), 'stake.html: marked in the nav');
const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<code[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, ' ');
check(visible === visible.toLowerCase(), 'stake.html: static copy is lowercase');
check(!/\b(apr|apy)\b(?! here)/i.test(visible), 'stake.html: no apr claim');
for (const f of readdirSync(WEB).filter((f) => f.endsWith('.html') && f !== 'stake.html')) {
  check(/href="\/stake"/.test(readFileSync(join(WEB, f), 'utf8')), `${f}: links /stake`);
}
const idx = readFileSync(join(WEB, 'index.html'), 'utf8'), calc = readFileSync(join(WEB, 'lock-calculator.html'), 'utf8');
for (const [name, s] of [['index.html', idx], ['lock-calculator.html', calc]]) {
  const card = s.match(/<(div|p) [^>]*data-stake-preview[\s\S]*?<\/\1>/)?.[0] || '';
  check(card.includes('href="/stake"') && card.includes('devnet preview · test tokens only'), `${name}: the way in says devnet, test tokens only`);
}
check(html.includes('href="/lock-calculator"'), 'stake.html: links the calculator');
// the owner's wording on funding (2026-12-21): the design, never a claim that fees are flowing
for (const [name, s] of [['stake.html', visible], ['index.html', idx], ['lock-calculator.html', calc]]) {
  check(s.includes('designed to be funded by $calm creator fees') && s.includes('nothing is paid until sol is deposited'), `${name}: how rewards are meant to be funded`);
}
check(visible.includes("that isn't switched on"), 'stake.html: creator fees are not flowing today');
check(/7, 14 or 30 days/.test(visible) && !/90/.test(visible), 'stake.html: 7, 14 or 30 days');
check(['connect', 'faucet', 'lock', 'share', 'claim'].every((s) => html.includes(`data-step="${s}"`)) && html.includes('id="devnet-help"'), 'stake.html: the five steps and the devnet help');

// the loader and the panel
check(/getElementById\('stake-app'\)\) import\('\.\/stake\.mjs'\)/.test(readFileSync(join(ROOT, 'web-src', 'page.mjs'), 'utf8')), 'page.mjs: loads the panel only where it is mounted');
const panel = strip(readFileSync(join(ROOT, 'web-src', 'stake.mjs'), 'utf8'));
check(!/\d+(\.\d+)?\s*%\s*(apr|apy)|(apr|apy)\s*[:=]?\s*\d/i.test(panel), 'stake.mjs: no apr or apy figure');
check(panel.includes('/api/stake/summary?') && panel.includes("cluster: 'devnet'"), 'stake.mjs: reads the devnet summary');
check(/showConfirm\(act\)/.test(panel) && /prepare\(act, rec\)/.test(panel), 'stake.mjs: simulate (prepare), then a confirm step, before any signature');
check(!/fundIx|\bfund\(/.test(panel), 'stake.mjs: no funding from the page');
check(panel.includes("LABEL = 'devnet · test tokens only'") && (panel.match(/titled\(/g) || []).length >= 4, 'stake.mjs: the lock, wallet, review and positions panels each carry the test label');
check(['review test lock', 'sign on devnet', 'claim test sol', 'unstake test $calm', 'connect a devnet wallet', 'get 10,000 test $calm'].every((t) => panel.includes(t)), 'stake.mjs: every button says test or devnet');
check(/p\.days \+ ' days/.test(panel) && /p\.weight/.test(panel) && /day\(p\.unlock\)/.test(panel), 'stake.mjs: a position shows its own length, weight and unlock');
const { faucetHelp } = await import(pathToFileURL(join(ROOT, 'web-src', 'stake-values.mjs')).href);
for (const [api, says] of [['this wallet already used the faucet today.', /24 hours/], ['the faucet is done for today. try tomorrow.', /tomorrow/], ['the faucet is out of devnet sol for now.', /empty/], ['the faucet is not set up.', /empty/], ['slow down: three tries per ten minutes.', /ten minutes/], [undefined, /try again/]]) {
  check(says.test(faucetHelp(api)), `faucet: "${api}" in plain words`);
}

// the transaction half
const txs = strip(readFileSync(join(ROOT, 'web-src', 'stake-tx.mjs'), 'utf8'));
check(txs.includes("CHAIN = 'solana:devnet'") && txs.includes("RPC = '/api/rpc-devnet'"), 'stake-tx: devnet only, through the site\'s own relay');
check(!/signAndSendTransaction|signMessage|fundIx|initializeIx/.test(txs), 'stake-tx: signTransaction only; no fund or initialize');
check(/serializeMessage\(\)\)\.equals\(prepared\.message\)/.test(txs), 'stake-tx: the wallet must return the same message, byte for byte');

// the strict list, run
Object.assign(globalThis, { window: globalThis, addEventListener() {}, dispatchEvent() {}, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } } });
const M = await import(pathToFileURL(join(ROOT, 'web-src', 'stake-tx.mjs')).href);
const { Keypair, Transaction, SystemProgram } = await import('@solana/web3.js');
const kp = Keypair.generate();
const owner = kp.publicKey.toBase58();
const rec = { program: 'stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr', mint: Keypair.generate().publicKey.toBase58(), tokenProgram: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' };
const build = (act) => { const t = new Transaction(); t.add(...M.instructions(act, rec)); t.feePayer = kp.publicKey; t.recentBlockhash = Keypair.generate().publicKey.toBase58(); return t; };
const refuses = (f) => { try { f(); return false; } catch (e) { return /^Refused/.test(e.message); } };
const rejects = async (f, code) => { try { await f(); return false; } catch (e) { return e.code === code; } };
// Wallet Standard operates on serialized wire messages. Testing only the
// instruction list before serialization misses merged account privileges.
const account = { address: owner, publicKey: kp.publicKey.toBytes(), chains: [M.CHAIN] };
const other = { address: Keypair.generate().publicKey.toBase58(), chains: ['solana:mainnet'] };
const fixture = (accounts, chains = [M.CHAIN]) => ({
  name: 'local test', chains, accounts,
  features: {
    'standard:connect': { connect: async () => ({ accounts }) },
    'solana:signTransaction': { signTransaction: async (req) => {
      check(req.account === account && req.chain === M.CHAIN, 'wallet receives the matching devnet account');
      const tx = Transaction.from(req.transaction);
      tx.sign(kp);
      return [{ signedTransaction: tx.serialize() }];
    } },
  },
});
const wallet = await M.connect(fixture([other, account]));
check(wallet.address === owner, 'connect selects the devnet account even if it is second');
check(await rejects(() => M.connect(fixture([other])), 'wrong-network'), 'connect refuses a mainnet account from a multi-network wallet');
check(await rejects(() => M.connect(fixture([account], ['solana:mainnet'])), 'wrong-network'), 'connect refuses a mainnet-only wallet');
check(await rejects(() => M.connect(fixture([{ address: owner }])), 'wrong-network'), 'connect requires explicit devnet support');
check(await rejects(() => M.connect(fixture([])), 'no-account'), 'connect requires an account');
check(await rejects(() => M.connect(null), 'unsupported-wallet'), 'connect requires a wallet');
check(await rejects(() => M.connect(fixture([{ ...account, address: other.address }])), 'invalid-address'), 'connect refuses mismatched public key and address');
for (const act of [{ kind: 'stake', owner, amount: 1_000_000n, tier: 2, id: 9n }, { kind: 'claim', owner, id: 9n }, { kind: 'unstake', owner, id: 9n }]) {
  check(M.check(build(act), act, rec) === true, `strict list: a clean ${act.kind} passes`);
  const tx = build(act), message = tx.serializeMessage(), signed = await wallet.sign(tx);
  check(signed.verifySignatures() && signed.serializeMessage().equals(message) && M.check(signed, act, rec), `wallet round trip: ${act.kind} retains the reviewed message`);
  check(refuses(() => { const t = build(act); t.add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 })); M.check(t, act, rec); }), `strict list: ${act.kind} plus a transfer is refused`);
  check(refuses(() => { const t = build(act); t.feePayer = Keypair.generate().publicKey; M.check(t, act, rec); }), `strict list: ${act.kind} with another fee payer is refused`);
}
const st = { kind: 'stake', owner, amount: 1_000_000n, tier: 2, id: 9n };
check(M.stakeAccount(owner, rec) === M.instructions(st, rec)[1].keys[4].pubkey.toBase58(), 'available balance looks up exactly the token account the program will debit');
check(await rejects(() => M.stakeAccount(new Uint8Array(1), rec), 'invalid-address'), 'reject a truncated wallet key');
for (const field of ['amount', 'id']) {
  for (const invalid of [-1n, 2n ** 64n, Number.MAX_SAFE_INTEGER + 1, 1.5, null, undefined, '', '1.5', true]) {
    check(await rejects(() => M.instructions({ ...st, [field]: invalid }, rec), 'invalid-integer'), `reject invalid ${field} (${String(invalid)})`);
  }
}
const max = 2n ** 64n - 1n;
const encoded = M.instructions({ ...st, amount: String(max), id: max }, rec)[1].data;
check(encoded.readBigUInt64LE(8) === max && encoded.readBigUInt64LE(17) === max, 'u64 maximum encodes without truncation');
check(await rejects(() => M.instructions({ ...st, amount: 0n }, rec), 'program-6000'), 'reject zero stake');
check(await rejects(() => M.instructions({ ...st, owner: '' }, rec), 'invalid-address'), 'refuse malformed owner');
check(await rejects(() => M.instructions(st, { ...rec, cluster: 'mainnet' }), 'wrong-network'), 'refuse a mainnet deployment record');
check(refuses(() => M.instructions(null, rec)) && refuses(() => M.instructions({ ...st, kind: 'other' }, rec)), 'refuse missing or unknown action');
const pending = { tx: build(st), act: st, latest: {} };
pending.message = pending.tx.serializeMessage();
let prompts = 0;
const countWallet = { address: other.address, sign: async () => { prompts++; } };
check(await rejects(() => M.signAndSend(countWallet, pending, rec), 'wallet-changed') && !prompts, 'reject a different wallet before signature');
pending.tx.recentBlockhash = Keypair.generate().publicKey.toBase58();
check(await rejects(() => M.signAndSend({ ...countWallet, address: owner }, pending, rec), 'review-required') && !prompts, 'reject a changed message before signature');
check(refuses(() => M.check(build({ ...st, amount: 9_000_000n }), st, rec)), 'strict list: a changed amount is refused');
check(refuses(() => M.check(build({ ...st, tier: 0 }), st, rec)), 'strict list: a changed lock length is refused');
check(refuses(() => M.instructions(st, { ...rec, program: Keypair.generate().publicKey.toBase58() })), 'strict list: another program is refused');
check(M.friendly(new Error('simulation failed: {"InstructionError":[1,{"Custom":6003}]}')).message.includes('still locked'), 'errors: Locked reads in plain words');
check(M.friendly(new Error('User rejected the request.')).code === 'declined', 'errors: a declined wallet reads as declined');

console.log(fails ? `${fails} failed` : 'stake preview: all checks passed');
process.exit(fails ? 1 : 0);
