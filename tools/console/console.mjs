// The calm launch console (runs at http://127.0.0.1 only; see serve.mjs).
// Every step is one wallet approval. The deploy uses a helper key made in this tab's memory (never
// saved): your wallet funds it once, it writes the program in about 80 small transactions, hands the
// buffer to your wallet and returns what is left; then your wallet signs the deploy itself.
import { Buffer } from 'buffer';
import { Connection, Keypair, PublicKey, Transaction, SystemProgram, ComputeBudgetProgram, TransactionInstruction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { initPoolIx, addLiquidityIx, removeLiquidityIx, poolAddress, vaultAddress, lpAddress, ataAddress, createAtaIdempotent, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../../client/eidos.mjs';
import { decodePool } from '../../client/state.mjs';
import { burnSharesIxs, shareFacts } from './shares.mjs';
import { PDA as PUMP_PDA, PUMP_PROGRAM_ID } from '../../client/pumpcurve.mjs';
import { decodeCurve } from '../../client/pumpmath.mjs';
import { LOADER, BUFFER_HEADER, PROGRAMDATA_HEADER, PROGRAM_LEN, WRITE_CHUNK, createBuffer, write, setAuthority, closeBuffer, closeProgram, deploy, programDataAddress, readProgramData, extendProgram, upgrade, bufferIsBuild, buffersOf } from './loader.mjs';

if (!globalThis.Buffer) globalThis.Buffer = Buffer;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sol = (lamports) => `${(Number(lamports) / LAMPORTS_PER_SOL).toLocaleString('en-US', { maximumFractionDigits: 4 })} SOL`;
const short = (s) => `${String(s).slice(0, 4)}…${String(s).slice(-4)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
// each pool token's program, from the record (SPL Token unless it says Token-2022)
const progOf = (b58) => (b58 === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
const recProgs = (r) => ({ progA: progOf(r.tokenProgramA), progB: progOf(r.tokenProgramB) });

const NETS = {
  mainnet: { rpc: 'https://solana-rpc.publicnode.com', chain: 'solana:mainnet', timelock: 2_250, explorer: '' },
  devnet: { rpc: 'https://api.devnet.solana.com', chain: 'solana:devnet', timelock: 750, explorer: '?cluster=devnet' },
  local: { rpc: 'http://127.0.0.1:8899', chain: null, timelock: 20, explorer: '?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899' },
};
const DEV = new URLSearchParams(location.search).has('dev');

const S = { net: 'mainnet', info: null, conn: null, wallet: null, helper: null, programKp: null, rec: {} };
const net = () => NETS[S.net];
const xurl = (kind, id) => `https://explorer.solana.com/${kind}/${id}${net().explorer}`;
const xlink = (kind, id, text) => `<a href="${esc(xurl(kind, id))}" target="_blank" rel="noopener">${esc(text || short(id))}</a>`;

/* ── saved progress (addresses and signatures only, never keys) ─────── */
// calm's own names: the Eidos console ran on this same address (127.0.0.1:4180) and kept its record
// under its own names, which this console must never read
const KEY = () => `calm.console.${S.net}`;
const load = () => { try { S.rec = JSON.parse(localStorage.getItem(KEY()) || '{}'); } catch { S.rec = {}; } };
const save = () => localStorage.setItem(KEY(), JSON.stringify(S.rec));

/* ── wallets: Wallet Standard (Phantom, Solflare, Backpack) or, off mainnet, a test wallet ──── */
const registry = new Set();
addEventListener('wallet-standard:register-wallet', (e) => { try { e.detail?.({ register: (...ws) => { ws.forEach((w) => registry.add(w)); renderWallets(); return () => {}; } }); } catch {} });
dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register: (...ws) => { ws.forEach((w) => registry.add(w)); renderWallets(); return () => {}; } } }));

async function connectStandard(w) {
  const res = await w.features['standard:connect'].connect();
  const account = (res?.accounts || w.accounts)[0];
  const feature = w.features['solana:signTransaction'];
  return {
    kind: w.name, publicKey: new PublicKey(account.address),
    async sign(tx) {
      const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const [out] = await feature.signTransaction({ account, transaction: new Uint8Array(bytes), chain: net().chain });
      return Transaction.from(Buffer.from(out.signedTransaction));
    },
  };
}

function testWallet() {
  const k = `calm.console.testwallet.${S.net}`; // rehearsal only (never on mainnet); kept for this tab session
  let raw = sessionStorage.getItem(k);
  if (!raw) { raw = JSON.stringify(Array.from(Keypair.generate().secretKey)); sessionStorage.setItem(k, raw); }
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  return { kind: 'Test wallet', test: true, kp, publicKey: kp.publicKey, async sign(tx) { tx.partialSign(kp); return tx; } };
}

function renderWallets() {
  const box = $('#wallets');
  if (!box) return;
  box.innerHTML = '';
  const ws = [...registry].filter((w) => w.features?.['standard:connect'] && w.features['solana:signTransaction'] && net().chain && (w.chains || []).includes(net().chain));
  for (const w of ws) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = w.name;
    b.onclick = () => run('wallet', async () => { S.wallet = await connectStandard(w); });
    box.append(b);
  }
  if (S.net !== 'mainnet') {
    const b = document.createElement('button');
    b.className = 'btn ghost';
    b.textContent = 'Test wallet (rehearsal)';
    b.onclick = () => run('wallet', async () => { S.wallet = testWallet(); });
    box.append(b);
  }
  if (!box.children.length) box.innerHTML = '<p class="muted">No Solana wallet found in this browser. Install Phantom, make a fresh wallet, fund it, then reload this page.</p>';
}

/* ── sending ─────────────────────────────────────────────────────────── */
// compute limit set explicitly on every transaction; on mainnet a small priority fee so steps land
// when the network is busy (100,000 micro-lamports per unit: under 0.00003 SOL for the deploy)
const PRIORITY = () => (S.net === 'mainnet' ? 100_000 : 0);
// what a one-signature transaction with cu(units) costs: the base fee plus the priority fee
const feeFor = (units) => 5000 + Math.ceil((units * PRIORITY()) / 1_000_000);
const cu = (units) => [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...(PRIORITY() ? [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY() })] : [])];

async function confirm(sig, lastValidBlockHeight) {
  for (;;) {
    const st = (await S.conn.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new Error(`the transaction failed on chain: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
    if ((await S.conn.getBlockHeight('confirmed')) > lastValidBlockHeight) throw new Error('the transaction expired before it landed; try again');
    await sleep(1000);
  }
}

/** One wallet approval: build, pre-sign extra signers, ask the wallet, check it did not change, send. */
async function walletSend(ixs, { signers = [], remoteSign } = {}) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = S.wallet.publicKey;
  const { blockhash, lastValidBlockHeight } = await S.conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  const msg = tx.serializeMessage();
  if (remoteSign) tx.addSignature(remoteSign.publicKey, Buffer.from(await remoteSign.sign(msg), 'base64'));
  if (signers.length) tx.partialSign(...signers);
  const signed = await S.wallet.sign(tx);
  if (!Buffer.from(signed.serializeMessage()).equals(Buffer.from(msg))) throw new Error('the wallet changed the transaction, so it was not sent');
  for (const s of signers) if (!signed.signatures.find((x) => x.publicKey.equals(s.publicKey))?.signature) signed.partialSign(s);
  const sig = await S.conn.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
  return confirm(sig, lastValidBlockHeight);
}

/** A transaction paid and signed by keys in this tab (the helper), no wallet involved. */
async function keySend(ixs, payer, signers = []) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = payer.publicKey;
  const { blockhash, lastValidBlockHeight } = await S.conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.sign(payer, ...signers);
  const sig = await S.conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
  return confirm(sig, lastValidBlockHeight);
}

/* ── step 2: deploy ──────────────────────────────────────────────────── */
async function deployCosts() {
  const len = S.info.program.bytes;
  const [bufRent, pdRent, progRent] = await Promise.all([BUFFER_HEADER + len, PROGRAMDATA_HEADER + len, PROGRAM_LEN].map((n) => S.conn.getMinimumBalanceForRentExemption(n)));
  const writes = Math.ceil(len / WRITE_CHUNK);
  const helperFund = bufRent + (writes + 6) * 5000 + 2_000_000;
  return { len, bufRent, pdRent, progRent, writes, helperFund, total: pdRent + progRent + (writes + 10) * 5000 + 2_000_000 };
}

async function writeAll(so, buffer, helper, progress) {
  const chunks = [];
  for (let off = 0; off < so.length; off += WRITE_CHUNK) chunks.push(off);
  let left = new Set(chunks);
  for (let round = 0; left.size && round < 8; round++) {
    const { blockhash } = await S.conn.getLatestBlockhash('confirmed');
    const sent = new Map();
    for (const off of left) {
      const tx = new Transaction().add(...cu(4_000), write({ buffer, authority: helper.publicKey, offset: off, bytes: so.subarray(off, off + WRITE_CHUNK) }));
      tx.feePayer = helper.publicKey;
      tx.recentBlockhash = blockhash;
      tx.sign(helper);
      try { sent.set(off, await S.conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 })); } catch { /* retried next round */ }
      await sleep(S.net === 'local' ? 5 : 120); // stay under public RPC rate limits
    }
    for (let i = 0; i < 25 && left.size; i++) {
      await sleep(1500);
      const offs = [...sent.keys()].filter((o) => left.has(o));
      for (let j = 0; j < offs.length; j += 200) {
        const part = offs.slice(j, j + 200);
        const st = (await S.conn.getSignatureStatuses(part.map((o) => sent.get(o)))).value;
        part.forEach((o, k) => { if (st[k] && !st[k].err && st[k].confirmationStatus) left.delete(o); });
      }
      progress(chunks.length - left.size, chunks.length);
      if (offs.every((o) => !left.has(o))) break;
    }
  }
  if (left.size) throw new Error(`${left.size} pieces of the program did not land; try again`);
  const acct = await S.conn.getAccountInfo(buffer, 'confirmed');
  if (!acct || !Buffer.from(acct.data.subarray(BUFFER_HEADER, BUFFER_HEADER + so.length)).equals(Buffer.from(so))) throw new Error('the uploaded program does not match the file; try again');
}

/** Upload the program file into a new buffer through a helper key that lives only in this tab, then
 *  hand the buffer to the wallet and send the helper's remaining SOL back. Returns the buffer's address. */
async function uploadToWallet(c, step) {
  const owner = S.wallet.publicKey;
  const so = new Uint8Array(await (await fetch('/program.so', { cache: 'no-store' })).arrayBuffer());
  if (so.length !== c.len) throw new Error('the program file changed; reload the page');
  const helper = Keypair.generate();
  const buffer = Keypair.generate();
  S.helper = { helper, buffer };
  addEventListener('beforeunload', guard);
  try {
    say(step, `Approve in your wallet: send ${sol(c.helperFund)} to this tab's helper key, which pays for uploading the program.`);
    await walletSend([...cu(1_000), SystemProgram.transfer({ fromPubkey: owner, toPubkey: helper.publicKey, lamports: c.helperFund })]);
    say(step, 'Uploading the program: creating the upload buffer…');
    await keySend([...cu(10_000), ...createBuffer({ payer: helper.publicKey, buffer: buffer.publicKey, authority: helper.publicKey, lamports: c.bufRent, dataLen: c.len })], helper, [buffer]);
    await writeAll(so, buffer.publicKey, helper, (n, of) => say(step, `Uploading the program: ${n} of ${of} pieces. Keep this tab open.`));
    say(step, 'Uploaded and checked. Handing the upload to your wallet and returning what the helper has left…');
    const left = await S.conn.getBalance(helper.publicKey, 'confirmed');
    await keySend([...cu(10_000), setAuthority({ account: buffer.publicKey, authority: helper.publicKey, newAuthority: owner }), SystemProgram.transfer({ fromPubkey: helper.publicKey, toPubkey: owner, lamports: left - feeFor(10_000) })], helper);
  } catch (e) {
    e.rescue = true;
    throw e;
  } finally {
    removeEventListener('beforeunload', guard);
  }
  S.helper = null;
  return buffer.publicKey.toBase58();
}

async function deployProgram() {
  const c = await deployCosts();
  const owner = S.wallet.publicKey;
  // the program address: the calm vanity address on mainnet when available, otherwise a new one
  // (a new address's key lives only in this tab; if the tab was closed before the deploy, pick another:
  // nothing was created at the old one, and an upload already handed to your wallet still deploys)
  if (S.rec.programId && !S.info.vanity && !S.programKp) delete S.rec.programId;
  if (S.info.vanity && S.rec.programId !== S.info.vanity) { S.rec = { programId: S.info.vanity }; save(); }
  if (!S.rec.programId) {
    if (S.info.vanity) S.rec.programId = S.info.vanity;
    else { S.programKp = Keypair.generate(); S.rec.programId = S.programKp.publicKey.toBase58(); S.rec.programSecretInTab = true; }
    save();
  }
  const program = new PublicKey(S.rec.programId);

  // an upload already in your wallet (this console's, or one from before a reload) is deployed as it is
  const want = { authority: owner, hash: S.info.program.hash, maxLen: c.len };
  if (S.rec.buffer) {
    const a = await S.conn.getAccountInfo(new PublicKey(S.rec.buffer), 'confirmed');
    if (!a || !a.owner.equals(LOADER) || !(await bufferIsBuild(a.data, want))) { delete S.rec.buffer; save(); }
  }
  let found = null;
  if (!S.rec.buffer) {
    say('deploy', 'Looking for an earlier upload in your wallet…');
    let mine = [];
    try { mine = await buffersOf(S.conn, owner, want); }
    catch (e) { if (S.net === 'mainnet') throw new Error(`could not look for an earlier upload (${String(e?.message || e).slice(0, 80)}); press the step again`); }
    found = mine.find((b) => b.isBuild) || null;
    if (found) { S.rec.buffer = found.address; save(); }
  }
  if (!S.rec.buffer) { S.rec.buffer = await uploadToWallet(c, 'deploy'); save(); }
  const back = found ? found.lamports : await S.conn.getBalance(new PublicKey(S.rec.buffer), 'confirmed').catch(() => c.bufRent);
  say('deploy', `${found ? `Found your earlier upload (${short(found.address)}), the same build: deploying it, no new upload. ` : ''}Approve in your wallet: deploy the program. Your wallet becomes its upgrade authority. About ${sol(c.pdRent + c.progRent)} is held as rent by the program account; the upload's ${sol(back)} comes back to you in the same step.`);
  const remoteSign = S.info.vanity ? { publicKey: program, sign: async (msg) => { const r = await fetch('/api/sign-program', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cluster: S.net, message: Buffer.from(msg).toString('base64') }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j.signature; } } : null;
  const sig = await walletSend([...cu(200_000), ...deploy({ payer: owner, program, buffer: new PublicKey(S.rec.buffer), authority: owner, programLamports: c.progRent, maxDataLen: c.len })], { signers: S.programKp ? [S.programKp] : [], remoteSign });
  S.rec.deployTx = sig;
  delete S.rec.buffer;
  delete S.rec.programSecretInTab;
  save();
  S.programKp = null;
}

function guard(e) { e.preventDefault(); e.returnValue = ''; }

/** Close every upload buffer of the wallet's that the deploy will not use, returning its SOL. Before the
 *  deploy one upload of this build is kept (the deploy uses it); after the deploy none is needed. */
async function returnUploads() {
  const owner = S.wallet.publicKey;
  const c = await deployCosts();
  const pid = S.rec.programId || S.info.vanity;
  const deployed = pid ? Boolean(await S.conn.getAccountInfo(programDataAddress(new PublicKey(pid)), 'confirmed')) : false;
  say('deploy', 'Looking for uploads in your wallet…');
  const mine = await buffersOf(S.conn, owner, { authority: owner, hash: S.info.program.hash, maxLen: c.len });
  const keep = deployed ? null : (mine.find((b) => b.address === S.rec.buffer && b.isBuild) || mine.find((b) => b.isBuild))?.address;
  const spare = mine.filter((b) => b.address !== keep);
  if (!spare.length) throw new Error(keep ? `nothing to return: your one upload (${short(keep)}) is the one the deploy uses` : 'nothing to return: your wallet holds no uploads');
  const total = spare.reduce((n, b) => n + b.lamports, 0);
  for (let i = 0; i < spare.length; i += 8) {
    const part = spare.slice(i, i + 8);
    say('deploy', `Approve in your wallet: close ${part.length} unused upload${part.length > 1 ? 's' : ''} and return ${sol(part.reduce((n, b) => n + b.lamports, 0))} to your wallet.${keep ? ` The upload the deploy uses (${short(keep)}) stays.` : ''}`);
    await walletSend([...cu(5_000 * part.length), ...part.map((b) => closeBuffer({ buffer: new PublicKey(b.address), authority: owner, recipient: owner }))]);
  }
  if (S.rec.buffer && spare.some((b) => b.address === S.rec.buffer)) { delete S.rec.buffer; save(); }
  S.returned = `Returned ${sol(total)} from ${spare.length} unused upload${spare.length > 1 ? 's' : ''}.`;
}

/** If an upload stopped part way, close the buffer and send everything back to the wallet. */
async function rescue() {
  if (!S.helper) return;
  const { helper, buffer } = S.helper;
  const owner = S.wallet.publicKey;
  const acct = await S.conn.getAccountInfo(buffer.publicKey, 'confirmed');
  const ixs = [];
  if (acct) ixs.push(closeBuffer({ buffer: buffer.publicKey, authority: helper.publicKey, recipient: helper.publicKey }));
  const bal = await S.conn.getBalance(helper.publicKey, 'confirmed');
  if (ixs.length) await keySend(ixs, helper);
  const after = await S.conn.getBalance(helper.publicKey, 'confirmed');
  if (after > 5000) await keySend([SystemProgram.transfer({ fromPubkey: helper.publicKey, toPubkey: owner, lamports: after - 5000 })], helper);
  S.helper = null;
  return bal;
}

/* ── step 3: the pool ────────────────────────────────────────────────── */
async function readMint(addr) {
  let key;
  try { key = new PublicKey(addr.trim()); } catch { throw new Error('that is not a Solana address'); }
  const a = await S.conn.getAccountInfo(key, 'confirmed');
  if (!a) throw new Error('no such token on this network');
  const d = Buffer.from(a.data);
  if (a.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    // the program accepts a Token-2022 mint only with informational extensions (metadata and group
    // pointers, as pump.fun coins have); say why here instead of letting the transaction fail
    const bad = t22Refused(d);
    if (bad) throw new Error(`this Token-2022 coin has a feature the calm pool refuses (${bad}), because it could take or block the pool's tokens`);
    return { key, prog: TOKEN_2022_PROGRAM_ID, decimals: d[44], supply: d.readBigUInt64LE(36) };
  }
  if (!a.owner.equals(TOKEN_PROGRAM_ID) || a.data.length !== 82) throw new Error('that address is not a token mint');
  return { key, prog: TOKEN_PROGRAM_ID, decimals: d[44], supply: d.readBigUInt64LE(36) };
}

const T22_NAMES = { 1: 'transfer fee', 3: 'close authority', 4: 'confidential transfers', 6: 'default frozen accounts', 9: 'non-transferable', 10: 'interest-bearing', 12: 'permanent delegate', 14: 'transfer hook', 16: 'confidential transfer fee', 24: 'confidential mint and burn', 25: 'scaled amounts', 26: 'pausable' };
/** The same rule as the program's mint_allowed: null when allowed, else the first refused feature. */
function t22Refused(d) {
  if (d.length === 82) return null;
  if (d.length < 166 || d[165] !== 1) return 'not a mint';
  for (let o = 166; o + 4 <= d.length;) {
    const t = d.readUInt16LE(o), l = d.readUInt16LE(o + 2);
    if (t === 0) break;
    if (t < 18 || t > 23 || o + 4 + l > d.length) return T22_NAMES[t] || `extension ${t}`;
    o += 4 + l;
  }
  return null;
}

async function createPool() {
  const owner = S.wallet.publicKey;
  const program = new PublicKey(S.rec.programId);
  const A = await readMint($('#mint-a').value);
  const B = $('#mint-b').value.trim() ? await readMint($('#mint-b').value) : await readMint(WSOL.toBase58());
  if (A.key.equals(B.key)) throw new Error('the two tokens must differ');
  const timelock = Number($('#timelock').value);
  if (!(timelock >= 1)) throw new Error('the timelock must be at least 1 slot');
  const genome = Buffer.from(S.info.seed.genome, 'hex');
  const cert = Buffer.from(S.info.seed.cert, 'hex');
  const authority = new PublicKey(S.info.loopKey);
  say('pool', 'Approve in your wallet: open the pool. The fee-curve server is set as its fee authority in the same step.');
  const sig = await walletSend([...cu(400_000), initPoolIx({ creator: owner, authority, mintA: A.key, mintB: B.key, timelock, genome, cert, programId: program, progA: A.prog, progB: B.prog })]);
  const pool = poolAddress(A.key, B.key, program);
  Object.assign(S.rec, {
    pool: pool.toBase58(), mintA: A.key.toBase58(), mintB: B.key.toBase58(), decimalsA: A.decimals, decimalsB: B.decimals,
    tokenProgramA: A.prog.toBase58(), tokenProgramB: B.prog.toBase58(),
    vaultA: vaultAddress(pool, A.key, program).toBase58(), vaultB: vaultAddress(pool, B.key, program).toBase58(), lpMint: lpAddress(pool, program).toBase58(),
    authority: authority.toBase58(), timelockSlots: timelock, initTx: sig, gen0Cert: S.info.seed.cert, createdAt: new Date().toISOString(),
  });
  save();
}

/* ── step 4: first liquidity ─────────────────────────────────────────── */
const units = (str, dec) => {
  const s = String(str).trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null;
  const [i, f = ''] = s.split('.');
  return BigInt(i || '0') * 10n ** BigInt(dec) + BigInt((f + '0'.repeat(dec)).slice(0, dec) || '0');
};

// pump.fun's price for the coin right now (SOL per coin), from its bonding curve; null when there is no
// curve, the curve has completed (graduated), or the pool is not coin/SOL. A guide only: it never blocks.
async function pumpPrice() {
  const r = S.rec;
  if (!r.mintA || r.mintB !== WSOL.toBase58()) return null;
  const acc = await S.conn.getAccountInfo(PUMP_PDA.curve(new PublicKey(r.mintA)), 'confirmed').catch(() => null);
  if (!acc || !acc.owner.equals(PUMP_PROGRAM_ID)) return null;
  const c = decodeCurve(acc.data);
  if (c.complete || c.vTok === 0n) return { complete: true };
  return { price: (Number(c.vSol) / 1e9) / (Number(c.vTok) / 10 ** (r.decimalsA ?? 6)), at: Date.now() };
}
// the box typed last drives: with a pump.fun price the other box follows it, so the start is always pump.fun's
let liqDriver = 'a';
async function refreshPump() {
  S.pump = await pumpPrice().catch(() => null);
  liqPreview();
}

function liqPreview() {
  const r = S.rec;
  const pp = S.pump?.price;
  if (pp && liqDriver === 'a') {
    const a0 = units($('#liq-a').value, r.decimalsA ?? 6);
    $('#liq-b').value = a0 ? String(Number((Number(a0) / 10 ** (r.decimalsA ?? 6) * pp).toPrecision(6))) : '';
  } else if (pp && liqDriver === 'b') {
    const b0 = units($('#liq-b').value, r.decimalsB ?? 9);
    const dA = r.decimalsA ?? 6;
    $('#liq-a').value = b0 ? String(Math.floor((Number(b0) / 10 ** (r.decimalsB ?? 9)) / pp * 10 ** dA) / 10 ** dA) : '';
  }
  const a = units($('#liq-a').value, r.decimalsA ?? 6), b = units($('#liq-b').value, r.decimalsB ?? 9);
  const pumpNote = S.pump?.complete ? " pump.fun's curve for this coin has completed: compare your start with its PumpSwap price before you add." : '';
  if (!a || !b) { $('#liq-preview').textContent = pumpNote.trim(); return null; }
  const price = (Number(b) / 10 ** r.decimalsB) / (Number(a) / 10 ** r.decimalsA);
  const nameB = r.mintB === WSOL.toBase58() ? 'SOL' : 'token B';
  const fmt = (x) => Number(x.toPrecision(6)).toLocaleString('en-US', { maximumSignificantDigits: 6 });
  let vs = pumpNote;
  S.liqGap = null;
  if (pp) {
    const off = (price / pp - 1) * 100;
    S.liqGap = off;
    vs = ` pump.fun now: ${fmt(pp)} SOL per coin; your start is ${Math.abs(off) < 0.05 ? 'the same' : `${Math.abs(off).toFixed(Math.abs(off) < 10 ? 1 : 0)}% ${off > 0 ? 'above' : 'below'} it`}.${Math.abs(off) >= 2 ? ' Warning: traders will buy or sell against the gap until the two prices meet, at the pool\'s expense. Add right after opening the pool, at pump.fun\'s price.' : ''}`;
  }
  $('#liq-preview').textContent = `Starting price: ${fmt(price)} ${nameB} per coin.${vs} You put in ${$('#liq-a').value} coins and ${$('#liq-b').value} ${nameB}; you get the pool's shares (a tiny fixed amount, 1,000 units, stays locked in the pool forever, as in every constant-product pool).`;
  return { a, b };
}

const isqrt = (n) => { if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };

async function addLiquidity() {
  // pump.fun's price moves fast at launch: read it again now (the SOL box follows it unless typed by hand)
  if (S.pump) await refreshPump();
  const q = liqPreview();
  if (!q) throw new Error('enter both amounts');
  if (S.liqGap != null && Math.abs(S.liqGap) >= 2) {
    const key = `${q.a}:${q.b}`;
    if (S.liqAck !== key) { S.liqAck = key; throw new Error(`Your start is ${Math.abs(S.liqGap).toFixed(1)}% ${S.liqGap > 0 ? 'above' : 'below'} pump.fun's price right now. Clear the SOL box to follow pump.fun's price, or press Add again to start here anyway.`); }
  }
  const r = S.rec, owner = S.wallet.publicKey, program = new PublicKey(r.programId);
  const mintA = new PublicKey(r.mintA), mintB = new PublicKey(r.mintB);
  const lp = new PublicKey(r.lpMint);
  // say so here, not as a failed transaction: too few coins (the price moved since the dev buy) or too little SOL
  const held = await S.conn.getParsedTokenAccountsByOwner(owner, { mint: mintA }, 'confirmed').then((g) => g.value.reduce((s, x) => s + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n)).catch(() => null);
  if (held != null && held < q.a) throw new Error(`this wallet holds ${(Number(held) / 10 ** r.decimalsA).toLocaleString('en-US')} coins, fewer than ${$('#liq-a').value}: press "Use all of them" (the SOL follows pump.fun's price) or type a smaller SOL amount`);
  const lamports = await S.conn.getBalance(owner, 'confirmed');
  if (mintB.equals(WSOL) && BigInt(lamports) < q.b + 10_000_000n) throw new Error(`this wallet holds ${sol(lamports)}: keep at least 0.01 SOL above the ${$('#liq-b').value} SOL you add, for the share account's rent and fees`);
  // the first deposit only: read the pool again now, and stop if anyone has added to it already
  const acc = await S.conn.getAccountInfo(new PublicKey(r.pool), 'confirmed');
  if (!acc) throw new Error('the pool is not on chain yet: open it first (step 3)');
  if (decodePool(acc.data).pool.supply > 0n) throw new Error('the pool already has liquidity in it, so this is not its first deposit: stop and ask Claude before adding');
  // the program gives the first deposit isqrt(coins × SOL) − 1,000 shares; accept no less than 99% of that
  const first = isqrt(q.a * q.b) - 1000n;
  if (first <= 0n) throw new Error('those amounts are too small for a first deposit');
  const minShares = (first * 99n) / 100n;
  const ixs = [...cu(300_000)];
  const wrap = mintB.equals(WSOL);
  const wsolAta = ataAddress(owner, WSOL);
  if (wrap) {
    ixs.push(createAtaIdempotent(owner, owner, WSOL), SystemProgram.transfer({ fromPubkey: owner, toPubkey: wsolAta, lamports: q.b }),
      new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wsolAta, isSigner: false, isWritable: true }], data: Buffer.from([17]) }));
  }
  ixs.push(createAtaIdempotent(owner, owner, lp), addLiquidityIx({ user: owner, mintA, mintB, maxA: q.a, maxB: q.b, minShares, programId: program, ...recProgs(r) }));
  if (wrap) ixs.push(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wsolAta, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }], data: Buffer.from([9]) }));
  say('liq', 'Approve in your wallet: add the first liquidity.');
  r.depositTx = await walletSend(ixs);
  save();
}

/* ── step 4b: burn the team's pool shares ────────────────────────────── */
async function burnShares() {
  if ($('#burn-word').value.trim().toUpperCase() !== 'BURN') throw new Error('type BURN to confirm');
  const r = S.rec, owner = S.wallet.publicKey, lpMint = new PublicKey(r.lpMint);
  const mint = await S.conn.getAccountInfo(lpMint, 'confirmed');
  if (!mint || !mint.owner.equals(TOKEN_PROGRAM_ID)) throw new Error("the pool's share token is not on this network");
  const bal = await S.conn.getTokenAccountBalance(ataAddress(owner, lpMint), 'confirmed').catch(() => null);
  const amount = BigInt(bal?.value?.amount || 0);
  if (amount === 0n) throw new Error('this wallet holds none of the pool\'s shares');
  const pool = decodePool((await S.conn.getAccountInfo(new PublicKey(r.pool), 'confirmed')).data).pool;
  const pct = shareFacts({ supply: pool.supply, minted: 0n, held: amount }).heldPct;
  say('burn', `Approve in your wallet: burn ${amount.toLocaleString('en-US')} pool shares (${pct}% of the pool). Permanent: that part of the pool stays in it forever.`);
  const tx = await walletSend([...cu(30_000), ...burnSharesIxs({ owner, lpMint, amount, decimals: bal.value.decimals })]);
  r.burns = [...(r.burns || []), { tx, shares: String(amount), pct, at: new Date().toISOString() }];
  save();
}

/* ── upgrade: replace the deployed program's code with this build ──────── */
async function upgradeProgram() {
  const c = await deployCosts();
  const owner = S.wallet.publicKey;
  const program = new PublicKey(S.rec.programId || S.info.vanity);
  const pd = await S.conn.getAccountInfo(programDataAddress(program), 'confirmed');
  if (!pd) throw new Error('no program at that address on this network');
  if (readProgramData(pd.data).authority !== owner.toBase58()) throw new Error("this wallet is not the program's upgrade authority");
  if (!S.rec.programId) { S.rec.programId = program.toBase58(); save(); }
  if (!S.rec.upgradeBuffer) { S.rec.upgradeBuffer = await uploadToWallet(c, 'upgrade'); save(); }
  const cap = pd.data.length - PROGRAMDATA_HEADER;
  if (c.len > cap) {
    const add = Math.max(c.len - cap, 10_240);
    const rent = (await S.conn.getMinimumBalanceForRentExemption(pd.data.length + add)) - pd.lamports;
    // the checked form where the cluster has it, else the older one: try it without signing first
    let checked = true;
    const probe = new Transaction().add(...cu(20_000), extendProgram({ program, authority: owner, payer: owner, bytes: add }));
    probe.feePayer = owner;
    probe.recentBlockhash = (await S.conn.getLatestBlockhash('confirmed')).blockhash;
    const sim = await S.conn.simulateTransaction(probe);
    if (sim.value.err && /InvalidInstructionData|invalid instruction data/i.test(JSON.stringify(sim.value))) checked = false;
    say('upgrade', `Approve in your wallet: make room for the larger program (${add.toLocaleString('en-US')} more bytes, about ${sol(Math.max(rent, 0))} more rent held by the program account).`);
    S.rec.extendTx = await walletSend([...cu(20_000), extendProgram({ program, authority: owner, payer: owner, bytes: add, checked })]);
    save();
  }
  say('upgrade', `Approve in your wallet: upgrade the program to this build. The upload's ${sol(c.bufRent)} comes back to you in the same step. The program address, the pool and its funds stay as they are.`);
  S.rec.upgradeTx = await walletSend([...cu(50_000), upgrade({ program, buffer: new PublicKey(S.rec.upgradeBuffer), authority: owner, spill: owner })]);
  delete S.rec.upgradeBuffer;
  save();
}

/* ── step 5: fund the fee-curve server; step 6: lock ─────────────────── */
async function fundLoop() {
  const amt = units($('#loop-sol').value, 9);
  if (!amt) throw new Error('enter an amount');
  say('loop', `Approve in your wallet: send ${sol(amt)} to the fee-curve server for its transaction fees.`);
  S.rec.loopFundTx = await walletSend([...cu(1_000), SystemProgram.transfer({ fromPubkey: S.wallet.publicKey, toPubkey: new PublicKey(S.info.loopKey), lamports: amt })]);
  save();
}

async function lockProgram() {
  if ($('#lock-word').value.trim().toUpperCase() !== 'LOCK') throw new Error('type LOCK to confirm');
  say('lock', 'Approve in your wallet: remove the upgrade authority. This cannot be undone.');
  S.rec.lockTx = await walletSend([...cu(5_000), setAuthority({ account: programDataAddress(new PublicKey(S.rec.programId)), authority: S.wallet.publicKey, newAuthority: null })]);
  save();
}

/* ── rehearsal helpers (devnet and local only) ───────────────────────── */
async function makeTestCoin() {
  const w = S.wallet;
  if (!w?.test) throw new Error('use the test wallet for this');
  // like a pump.fun coin: a Token-2022 mint with a metadata pointer, 6 decimals, a billion coins,
  // no freeze authority (the mint authority stays with the test wallet; it is a rehearsal coin)
  const T22 = TOKEN_2022_PROGRAM_ID;
  const mint = Keypair.generate();
  const space = 234; // 165 base and padding, 1 account type, 4 + 64 metadata pointer
  const rent = await S.conn.getMinimumBalanceForRentExemption(space);
  const ata = ataAddress(w.publicKey, mint.publicKey, T22);
  const ptr = Buffer.alloc(66); ptr[0] = 39; ptr[1] = 0; w.publicKey.toBuffer().copy(ptr, 2); mint.publicKey.toBuffer().copy(ptr, 34); // MetadataPointer Initialize: authority, address (the mint itself)
  const init = Buffer.alloc(67); init[0] = 20; init[1] = 6; w.publicKey.toBuffer().copy(init, 2); // InitializeMint2, 6 decimals, no freeze authority
  const mintTo = Buffer.alloc(9); mintTo[0] = 7; mintTo.writeBigUInt64LE(1_000_000_000n * 10n ** 6n, 1);
  const m = { pubkey: mint.publicKey, isSigner: false, isWritable: true };
  await walletSend([
    SystemProgram.createAccount({ fromPubkey: w.publicKey, newAccountPubkey: mint.publicKey, lamports: rent, space, programId: T22 }),
    new TransactionInstruction({ programId: T22, keys: [m], data: ptr }),
    new TransactionInstruction({ programId: T22, keys: [m], data: init }),
    createAtaIdempotent(w.publicKey, w.publicKey, mint.publicKey, T22),
    new TransactionInstruction({ programId: T22, keys: [m, { pubkey: ata, isSigner: false, isWritable: true }, { pubkey: w.publicKey, isSigner: true, isWritable: false }], data: mintTo }),
  ], { signers: [mint] });
  $('#mint-a').value = mint.publicKey.toBase58();
}

async function closeRehearsal() {
  if (S.net === 'mainnet') throw new Error('not on mainnet');
  await walletSend([...cu(10_000), closeProgram({ program: new PublicKey(S.rec.programId), authority: S.wallet.publicKey, recipient: S.wallet.publicKey })]);
  S.rec = {};
  save();
}

/** Rehearsal only: the test wallet withdraws its pool shares, burns its test coins, closes its token
 *  accounts and sends all its SOL to the address given, so the rehearsal's test SOL goes back. */
async function returnTestFunds() {
  if (S.net === 'mainnet' || !S.wallet?.test) throw new Error('rehearsal test wallet only');
  const to = new PublicKey($('#return-to').value.trim());
  const r = S.rec, owner = S.wallet.publicKey;
  const close = (acct, prog = TOKEN_PROGRAM_ID) => new TransactionInstruction({ programId: prog, keys: [{ pubkey: acct, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
  const bal = async (a) => { const x = await S.conn.getTokenAccountBalance(a, 'confirmed').catch(() => null); return x ? BigInt(x.value.amount) : null; };
  const ixs = [];
  let rent = 0;
  if (r.pool && r.programId) {
    const program = new PublicKey(r.programId), mintA = new PublicKey(r.mintA), mintB = new PublicKey(r.mintB), lp = new PublicKey(r.lpMint);
    const { progA, progB } = recProgs(r);
    const lpAta = ataAddress(owner, lp), ataB = ataAddress(owner, mintB, progB);
    // 1: take every pool share out (SOL comes out wrapped, so unwrap it) and close the share account
    const shares = await bal(lpAta);
    const one = [];
    if (shares) one.push(createAtaIdempotent(owner, owner, mintB, progB), removeLiquidityIx({ user: owner, mintA, mintB, shares, programId: program, progA, progB }));
    if (shares != null) one.push(close(lpAta));
    if (shares && mintB.equals(WSOL)) one.push(close(ataB, progB));
    if (one.length) { say('lock', 'Withdrawing the test wallet\'s pool shares.'); r.withdrawTx = await walletSend([...cu(100_000), ...one]); }
    // 2: burn the test coins it now holds and close that account
    const ataA = ataAddress(owner, mintA, progA), coins = await bal(ataA);
    if (coins != null) {
      const data = Buffer.alloc(9); data[0] = 8; data.writeBigUInt64LE(coins, 1);
      ixs.push(new TransactionInstruction({ programId: progA, keys: [{ pubkey: ataA, isSigner: false, isWritable: true }, { pubkey: mintA, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }], data }), close(ataA, progA));
      rent = await S.conn.getBalance(ataA, 'confirmed');
    }
  }
  // 3: everything left, including the rent the closed account returns, goes to the address given
  const left = (await S.conn.getBalance(owner, 'confirmed')) + rent - 5000;
  if (left > 0) ixs.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: to, lamports: left }));
  if (ixs.length) { say('lock', 'Sending the test wallet\'s SOL back.'); r.returnTx = await walletSend(ixs); }
  save();
}

/* ── reading the chain: which steps are done ─────────────────────────── */
async function readState() {
  const st = { deployed: false, upgradeAuthority: undefined, hashOk: false, pool: null, loopSol: 0, walletSol: null };
  const r = S.rec;
  const pid = r.programId || S.info?.vanity;
  if (pid) {
    const pd = await S.conn.getAccountInfo(programDataAddress(new PublicKey(pid)), 'confirmed');
    if (pd) {
      const p = readProgramData(pd.data);
      st.deployed = true;
      st.upgradeAuthority = p.authority;
      let end = p.image.length;
      while (end > 0 && p.image[end - 1] === 0) end--;
      st.hash = Buffer.from(await crypto.subtle.digest('SHA-256', p.image.subarray(0, end))).toString('hex');
      st.hashOk = st.hash === S.info.program.hash;
    }
  }
  if (r.pool) {
    const a = await S.conn.getAccountInfo(new PublicKey(r.pool), 'confirmed');
    if (a) st.pool = decodePool(a.data);
  }
  st.loopSol = await S.conn.getBalance(new PublicKey(S.info.loopKey), 'confirmed');
  if (S.wallet) st.walletSol = await S.conn.getBalance(S.wallet.publicKey, 'confirmed');
  if (st.pool && S.wallet && r.lpMint) {
    const lp = new PublicKey(r.lpMint);
    const [held, minted] = await Promise.all([
      S.conn.getTokenAccountBalance(ataAddress(S.wallet.publicKey, lp), 'confirmed').then((b) => BigInt(b.value.amount)).catch(() => 0n),
      S.conn.getTokenSupply(lp, 'confirmed').then((b) => BigInt(b.value.amount)).catch(() => null),
    ]);
    st.shares = { held, ...(minted != null ? shareFacts({ supply: st.pool.pool.supply, minted, held }) : {}) };
  }
  // before the first deposit: the wallet's coins, for "use all"
  if (st.pool && st.pool.pool.supply === 0n && S.wallet && r.mintA) {
    const got = await S.conn.getParsedTokenAccountsByOwner(S.wallet.publicKey, { mint: new PublicKey(r.mintA) }, 'confirmed').catch(() => null);
    st.coins = got ? got.value.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n) : null;
  }
  return st;
}

/* ── page ────────────────────────────────────────────────────────────── */
function say(step, text, kind = '') { const el = $(`#s-${step} .say`); if (el) { el.className = `say ${kind}`; el.innerHTML = esc(text); } }

async function run(step, fn) {
  document.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try { await fn(); say(step, S.returned || 'Done.', 'ok'); S.returned = null; }
  catch (e) {
    let msg = String(e?.message || e).split('\n')[0];
    if (/User rejected|rejected the request|declined/i.test(msg)) msg = 'You declined in the wallet. Nothing was signed.';
    if (e?.rescue && S.helper) {
      try { await rescue(); msg += ' The upload was cancelled and the helper sent everything back to your wallet.'; }
      catch (r) { msg += ` Cancelling the upload also failed (${String(r.message || r).slice(0, 120)}); keep this tab open and press the step again.`; }
    }
    say(step, msg, 'err');
  }
  await refresh();
}

async function refresh() {
  const st = S.info ? await readState().catch(() => null) : null;
  const r = S.rec;
  const w = S.wallet;
  const done = {
    wallet: Boolean(w),
    deploy: Boolean(st?.deployed),
    pool: Boolean(st?.pool),
    liq: Boolean(st?.pool && st.pool.pool.supply > 0n),
    burn: Boolean(st?.pool && st.pool.pool.supply > 0n && st.shares && st.shares.held === 0n && r.burns?.length),
    loop: (st?.loopSol || 0) >= 0.02 * LAMPORTS_PER_SOL,
    lock: st?.deployed && st.upgradeAuthority === null,
  };
  for (const [k, v] of Object.entries(done)) $(`#s-${k}`)?.classList.toggle('done', Boolean(v));
  $('#who').innerHTML = w ? `${esc(w.kind)} <b>${esc(w.publicKey.toBase58())}</b>${st?.walletSol != null ? ` · ${sol(st.walletSol)}` : ''}${w.test && S.net === 'local' ? ' <button class="link" id="airdrop">airdrop 5 SOL</button>' : ''}` : 'not connected';
  $('#airdrop')?.addEventListener('click', () => run('wallet', async () => { const s = await S.conn.requestAirdrop(w.publicKey, 5 * LAMPORTS_PER_SOL); await S.conn.confirmTransaction(s, 'confirmed'); }));
  $('#deploy-info').innerHTML = st?.deployed
    ? `Program ${xlink('address', r.programId || S.info.vanity, r.programId || S.info.vanity)}. Code hash ${st.hashOk ? `<span class="ok">matches ${S.info.program.staged ? 'this build (the staged upgrade)' : 'the published build'}</span>` : `<span class="err">does not match ${S.info.program.staged ? 'this build (the staged upgrade): upgrade below' : 'the published build'}</span>`}. Upgrade authority: ${st.upgradeAuthority ? esc(st.upgradeAuthority === w?.publicKey.toBase58() ? 'your wallet' : st.upgradeAuthority) : '<b>none, locked forever</b>'}.`
    : `Program file ${S.info ? `${S.info.program.bytes.toLocaleString('en-US')} bytes, hash ${esc(S.info.program.hash.slice(0, 16))}… (the build on the verify page)` : ''}.${S.info?.vanity ? ` Address: ${esc(S.info.vanity)}.` : ''}`;
  $('#pool-info').innerHTML = st?.pool ? `Pool ${xlink('address', r.pool, r.pool)} for ${xlink('address', r.mintA)} / ${xlink('address', r.mintB, r.mintB === WSOL.toBase58() ? 'SOL' : short(r.mintB))}. Fee authority: the fee-curve server ${esc(short(st.pool.authority))}; timelock ${st.pool.timelock.toLocaleString('en-US')} slots.` : '';
  if (st?.pool && st.pool.pool.supply === 0n && r.mintA && (!S.pump || Date.now() - (S.pump.at || 0) > 20_000)) refreshPump();
  $('#liq-info').innerHTML = st?.pool && st.pool.pool.supply > 0n ? `In the pool: ${(Number(st.pool.pool.ra) / 10 ** r.decimalsA).toLocaleString('en-US')} coins and ${(Number(st.pool.pool.rb) / 10 ** r.decimalsB).toLocaleString('en-US')} ${r.mintB === WSOL.toBase58() ? 'SOL' : 'B'}.`
    : st?.coins != null ? `This wallet holds ${(Number(st.coins) / 10 ** (r.decimalsA ?? 6)).toLocaleString('en-US')} coins. <button class="link" id="liq-all">Use all of them</button>` : '';
  $('#liq-all')?.addEventListener('click', () => { $('#liq-a').value = String(Number(st.coins) / 10 ** (r.decimalsA ?? 6)); $('#liq-a').oninput(); });
  const sh = st?.shares;
  $('#burn-info').innerHTML = !sh ? '' : `This wallet holds ${sh.held.toLocaleString('en-US')} pool shares${sh.heldPct != null ? ` (${sh.heldPct}% of the pool)` : ''}.${sh.permanentPct != null ? ` Burned or locked for good, out of the pool's ${st.pool.pool.supply.toLocaleString('en-US')} shares: ${sh.permanentPct}%.` : ''}${r.burns?.length ? ` Burns: ${r.burns.map((b) => xlink('tx', b.tx, b.at.slice(0, 10))).join(', ')}.` : ''}`;
  $('#loop-info').innerHTML = S.info ? `Server address ${esc(S.info.loopKey)} (its key stays on this computer). Balance ${sol(st?.loopSol || 0)}.` : '';
  const can = (k) => Boolean(w) && !st?.closed && {
    deploy: !done.deploy, pool: done.deploy && !done.pool && st.upgradeAuthority === w.publicKey.toBase58(),
    liq: done.pool && !done.liq, burn: Boolean(st?.shares?.held > 0n), loop: true, lock: done.deploy && done.pool && st.upgradeAuthority === w.publicKey.toBase58(),
    coin: w.test, close: S.net !== 'mainnet' && done.deploy && st.upgradeAuthority === w.publicKey.toBase58(),
    upgrade: done.deploy && !st.hashOk && st.upgradeAuthority === w.publicKey.toBase58(),
  }[k];
  $('#s-upgrade').hidden = !(st?.deployed && !st.hashOk && st.upgradeAuthority);
  $('#upgrade-info').innerHTML = st?.deployed ? `On chain now: code hash ${esc((st.hash || '').slice(0, 16))}…. This build: ${S.info.program.bytes.toLocaleString('en-US')} bytes, hash ${esc(S.info.program.hash.slice(0, 16))}…${S.info.program.staged ? ' (the staged upgrade in launch/upgrade.json)' : ''}.` : '';
  for (const k of ['deploy', 'pool', 'liq', 'burn', 'loop', 'lock', 'coin', 'close', 'upgrade']) { const b = $(`#do-${k}`); if (b) b.disabled = !can(k); }
  document.querySelectorAll('#wallets button').forEach((b) => { b.disabled = false; });
  $('#net').disabled = false;
  for (const id of ['#copy', '#restart', '#do-return']) $(id).disabled = false;
  $('#do-uploads').disabled = !w;
  $('#rehearse').hidden = S.net === 'mainnet';
  $('#return-row').hidden = S.net === 'mainnet' || !S.wallet?.test;
  if (done.liq && st) {
    const rec = { cluster: S.net, programId: r.programId, pool: r.pool, mintA: r.mintA, mintB: r.mintB, decimalsA: r.decimalsA, decimalsB: r.decimalsB, tokenProgramA: r.tokenProgramA, tokenProgramB: r.tokenProgramB, vaultA: r.vaultA, vaultB: r.vaultB, lpMint: r.lpMint, authority: r.authority, upgradeAuthority: st.upgradeAuthority, timelockSlots: r.timelockSlots, deployTx: r.deployTx, initTx: r.initTx, depositTx: r.depositTx, burns: r.burns, loopFundTx: r.loopFundTx, lockTx: r.lockTx, gen0Cert: r.gen0Cert, createdAt: r.createdAt };
    $('#final').hidden = false;
    $('#record').value = JSON.stringify(rec, null, 1);
    $('#final-links').innerHTML = `${xlink('address', r.programId, 'Program')} · ${xlink('address', r.pool, 'Pool')} · ${xlink('address', r.mintA, 'Coin')} · ${xlink('address', r.authority, 'Fee-curve server')}`;
    if (!S.savedOnce) { S.savedOnce = true; fetch('/api/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cluster: S.net, record: rec }) }).then((x) => x.json()).then((j) => { $('#saved').textContent = j.saved ? `Also saved on this computer as ${j.saved}${/\.\w{8}\.json$/.test(j.saved) ? ' (a record for another pool was already there and was kept)' : ', where the fee-curve server reads it'}.` : `Not saved on this computer (${j.error || 'no answer'}): copy the record above and paste it to Claude.`; }).catch(() => { S.savedOnce = false; $('#saved').textContent = 'Not saved on this computer (the console server did not answer): copy the record above and paste it to Claude.'; }); }
  } else $('#final').hidden = true;
}

async function setNet(n) {
  S.net = n;
  $('#net').value = n;
  S.wallet = null;
  S.savedOnce = false;
  document.querySelectorAll('.say').forEach((e) => { e.textContent = ''; e.className = 'say'; });
  load();
  S.info = await (await fetch(`/api/info?cluster=${n}`)).json();
  // a saved record for another program (an older console's, or another project's) is not ours: start empty
  if (S.info.vanity && S.rec.programId && S.rec.programId !== S.info.vanity) { S.rec = {}; save(); }
  // a fresh browser or a new port has no saved record: the program is the vanity address either way
  if (S.info.vanity && !S.rec.programId) { S.rec.programId = S.info.vanity; save(); }
  // a private RPC saved on this computer (keys/rpc.<network>.txt) is used through the local server
  $('#rpc').value = localStorage.getItem(`calm.console.rpc.${n}`) || (S.info.rpc ? location.origin + S.info.rpc : net().rpc);
  $('#timelock').value = S.rec.timelockSlots || net().timelock;
  S.conn = new Connection($('#rpc').value, 'confirmed');
  document.body.dataset.net = n;
  renderWallets();
  await refresh();
  const c = await deployCosts().catch(() => null);
  if (c) $('#deploy-cost').textContent = `Cost: about ${sol(c.total)}, nearly all of it rent the program account holds (yours again only if the program is ever closed). Your wallet needs about ${sol(c.helperFund + c.total)} for a moment, since the upload's ${sol(c.bufRent)} comes back during the deploy. ${c.writes} upload pieces, sent automatically.`;
  const [poolRent, vault, mint] = await Promise.all([1360, 165, 82].map((x) => S.conn.getMinimumBalanceForRentExemption(x))).catch(() => [0, 0, 0]);
  if (poolRent) $('#pool-cost').textContent = `Cost: about ${sol(poolRent + 2 * vault + mint + 10_000)} in rent for the pool's four accounts.`;
}

function boot() {
  const nets = DEV ? ['mainnet', 'devnet', 'local'] : ['mainnet', 'devnet'];
  $('#net').innerHTML = nets.map((n) => `<option value="${n}">${n === 'mainnet' ? 'Solana mainnet (real money)' : n === 'devnet' ? 'Solana devnet (rehearsal, free test SOL)' : 'Local validator (developer rehearsal)'}</option>`).join('');
  $('#net').onchange = (e) => setNet(e.target.value);
  $('#rpc').onchange = () => { localStorage.setItem(`calm.console.rpc.${S.net}`, $('#rpc').value.trim()); S.conn = new Connection($('#rpc').value.trim(), 'confirmed'); refresh(); };
  $('#do-deploy').onclick = () => run('deploy', deployProgram);
  $('#do-uploads').onclick = () => run('deploy', returnUploads);
  $('#do-pool').onclick = () => run('pool', createPool);
  $('#do-liq').onclick = () => run('liq', addLiquidity);
  $('#do-burn').onclick = () => run('burn', burnShares);
  // while the first deposit waits, keep pump.fun's price fresh (it moves fast at launch)
  setInterval(() => { if (S.rec.pool && !$('#s-liq').classList.contains('done') && S.pump?.price) refreshPump(); }, 10_000);
  $('#do-loop').onclick = () => run('loop', fundLoop);
  $('#do-lock').onclick = () => run('lock', lockProgram);
  $('#do-upgrade').onclick = () => run('upgrade', upgradeProgram);
  $('#do-coin').onclick = () => run('pool', makeTestCoin);
  $('#do-close').onclick = () => run('lock', closeRehearsal);
  $('#do-return').onclick = () => run('lock', returnTestFunds);
  $('#liq-a').oninput = () => { liqDriver = 'a'; return !S.pump || Date.now() - (S.pump.at || 0) > 20_000 ? refreshPump() : liqPreview(); };
  $('#liq-b').oninput = () => { liqDriver = 'b'; return !S.pump || Date.now() - (S.pump.at || 0) > 20_000 ? refreshPump() : liqPreview(); };
  $('#copy').onclick = () => { navigator.clipboard.writeText($('#record').value); $('#copy').textContent = 'Copied'; };
  $('#restart').onclick = () => { if (window.confirm('Forget this network\'s saved progress in this browser? Nothing on chain changes.')) { localStorage.removeItem(KEY()); setNet(S.net); } };
  setNet(DEV && new URLSearchParams(location.search).get('net') || 'mainnet');
}

boot();
