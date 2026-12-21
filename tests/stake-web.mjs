// /stake, the devnet staking preview: the page stays unlinked and says what it is, and the transaction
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
check(/<meta name="robots" content="noindex, nofollow">/.test(html), 'stake.html: noindex');
check(/<span class="sk-badge">devnet preview<\/span>/.test(html), 'stake.html: labelled "devnet preview"');
check(html.includes('id="stake-app"') && html.includes('/assets/page.js'), 'stake.html: mounts the panel through page.js');
check(!/aria-current/.test(html.split('<footer')[0]), 'stake.html: no nav item claims it');
const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<code[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, ' ');
check(visible === visible.toLowerCase(), 'stake.html: static copy is lowercase');
check(!/\b(apr|apy)\b(?! here)/i.test(visible), 'stake.html: no apr claim');
for (const f of readdirSync(WEB).filter((f) => f.endsWith('.html') && f !== 'stake.html')) {
  check(!/href="\/stake[?"#]/.test(readFileSync(join(WEB, f), 'utf8')), `${f}: does not link /stake before the owner reviews it`);
}

// the loader and the panel
check(/getElementById\('stake-app'\)\) import\('\.\/stake\.mjs'\)/.test(readFileSync(join(ROOT, 'web-src', 'page.mjs'), 'utf8')), 'page.mjs: loads the panel only where it is mounted');
const panel = strip(readFileSync(join(ROOT, 'web-src', 'stake.mjs'), 'utf8'));
check(!/\d+(\.\d+)?\s*%\s*(apr|apy)|(apr|apy)\s*[:=]?\s*\d/i.test(panel), 'stake.mjs: no apr or apy figure');
check(panel.includes('/api/stake/summary?') && panel.includes("cluster: 'devnet'"), 'stake.mjs: reads the devnet summary');
check(/showConfirm\(act\)/.test(panel) && /prepare\(act, rec\)/.test(panel), 'stake.mjs: simulate (prepare), then a confirm step, before any signature');
check(!/fundIx|\bfund\(/.test(panel), 'stake.mjs: no funding from the page');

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
for (const act of [{ kind: 'stake', owner, amount: 1_000_000n, tier: 2, id: 9n }, { kind: 'claim', owner, id: 9n }, { kind: 'unstake', owner, id: 9n }]) {
  check(M.check(build(act), act, rec) === true, `strict list: a clean ${act.kind} passes`);
  check(refuses(() => { const t = build(act); t.add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 })); M.check(t, act, rec); }), `strict list: ${act.kind} plus a transfer is refused`);
  check(refuses(() => { const t = build(act); t.feePayer = Keypair.generate().publicKey; M.check(t, act, rec); }), `strict list: ${act.kind} with another fee payer is refused`);
}
const st = { kind: 'stake', owner, amount: 1_000_000n, tier: 2, id: 9n };
check(refuses(() => M.check(build({ ...st, amount: 9_000_000n }), st, rec)), 'strict list: a changed amount is refused');
check(refuses(() => M.check(build({ ...st, tier: 0 }), st, rec)), 'strict list: a changed lock length is refused');
check(refuses(() => M.instructions(st, { ...rec, program: Keypair.generate().publicKey.toBase58() })), 'strict list: another program is refused');
check(M.friendly(new Error('simulation failed: {"InstructionError":[1,{"Custom":6003}]}')).message.includes('still locked'), 'errors: Locked reads in plain words');
check(M.friendly(new Error('User rejected the request.')).code === 'declined', 'errors: a declined wallet reads as declined');

console.log(fails ? `${fails} failed` : 'stake preview: all checks passed');
process.exit(fails ? 1 : 0);
