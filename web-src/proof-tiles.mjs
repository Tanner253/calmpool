// the four proof tiles on the home page, each a real check run in the visitor's browser against the
// chain through the site's relay: a spinner while it reads, then a tick (or a cross) and what it
// found, with a link to check it yourself. The same reads as /proof, kept short.
import { decodePool, base58 as bs58 } from '../client/state.mjs';
import { decode, feeOf, MAX_FEE } from '../client/math.mjs';
import { slotSec } from './ui.mjs';
import { PUMP_URL } from './launch.mjs';

/* global __CALM_DEPLOYMENT__, __CALM_PROGRAM__ */
const DEP = __CALM_DEPLOYMENT__;
const BUILD = __CALM_PROGRAM__;
const DEVNET = DEP.cluster === 'devnet';
const ex = (kind, a) => `https://explorer.solana.com/${kind}/${a}${DEVNET ? '?cluster=devnet' : ''}`;
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
let id = 0;
async function rpc(method, params) {
  const r = await fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const acct = (a) => rpc('getAccountInfo', [a, { encoding: 'base64', commitment: 'confirmed' }]).then((r) => r?.value);
let SEC = 0.4;
slotSec().then((s) => (SEC = s));
const mins = (slots) => { const m = (Number(slots) * SEC) / 60; return m < 90 ? `about ${Math.round(m)} minutes` : `about ${(m / 60).toFixed(1)} hours`; };

const checks = {
  async cap() {
    const st = decodePool(b64((await acct(DEP.pool)).data[0]));
    const g = decode(st.genome);
    const cert = document.getElementById('proof-cert');
    if (cert && Number.isFinite(st.generation)) { cert.href = `/source/v${st.generation + 1}.lean`; cert.textContent = `certificate for the ${DEVNET ? 'devnet ' : ''}program's current rule (v${st.generation + 1}) →`; }
    keys(st);
    return { ok: g.feeMax <= MAX_FEE, m: `${(g.feeMax / 10000).toFixed(1)}% max`, text: `read from the pool just now: the current rule tops out at ${(g.feeMax / 10000).toFixed(0)}%.`, href: '/proof#f-cap' };
  },
  async wait() {
    const st = decodePool(b64((await acct(DEP.pool)).data[0]));
    SEC = await slotSec();
    return { ok: Number(st.timelock) > 0, m: `${Number(st.timelock).toLocaleString('en')} slots`, s: `${Math.max(1, Math.round((Number(st.timelock) * SEC) / 60))} min wait${DEVNET ? ' (devnet)' : ''}`, text: `read from the pool: ${Number(st.timelock).toLocaleString('en')} slots is ${mins(st.timelock)}${DEVNET ? ' on devnet. on mainnet the wait is about 8 to 15 minutes (2,250 slots)' : ''}. ${st.pending ? 'one rule is waiting now.' : 'nothing is waiting now.'}`, href: '/proof#f-wait' };
  },
  async code() {
    const pd = b64((await acct(DEP.programId)).data[0]);
    const data = b64((await acct(bs58(pd.slice(4, 36)))).data[0]);
    const bytes = data.subarray(45);
    let end = bytes.length;
    while (end > 0 && bytes[end - 1] === 0) end--;
    const h = hex(await crypto.subtle.digest('SHA-256', bytes.subarray(0, end)));
    return { ok: h === BUILD.executableHash, m: `${h.slice(0, 10)}…`, s: h === BUILD.executableHash ? 'matches the build hash posted here' : 'differs from the build hash posted here', text: `hashed the program's bytes in your browser: ${h.slice(0, 10)}…, the same as the build hash posted here.`, bad: `the program's hash ${h.slice(0, 10)}… differs from the build hash posted here.`, href: ex('address', DEP.programId) };
  },
  async tax() {
    const st = decodePool(b64((await acct(DEP.pool)).data[0]));
    const m = await acct(st.mintA);
    let fee = false;
    if (m.owner !== TOKEN) {
      // token-2022: look for a transfer-fee extension (type 1) in the mint's extensions
      const d = b64(m.data[0]);
      for (let o = 166; o + 4 <= d.length;) { const t = d[o] | (d[o + 1] << 8), l = d[o + 2] | (d[o + 3] << 8); if (t === 1) fee = true; o += 4 + l; }
    }
    return { ok: !fee, m: m.owner === TOKEN ? 'spl token' : 'no transfer fee', s: 'no tax on transfer', text: m.owner === TOKEN ? `the ${DEVNET ? 'devnet test mint' : 'coin'} is a standard spl token: it has no way to charge anything on transfer.` : `the ${DEVNET ? 'devnet test mint' : 'coin'} has no transfer-fee extension: nothing is charged on transfer.`, href: ex('address', st.mintA) };
  },
  async upgrade() {
    const pd = b64((await acct(DEP.programId)).data[0]);
    const d = b64((await acct(bs58(pd.slice(4, 36)))).data[0]);
    const a = d[12] === 1 ? bs58(d.slice(13, 45)) : null;
    setKey('gov-up-key', a, a ? null : 'none: the program is final');
    if (!a) return { ok: true, m: 'final', s: 'no key can replace it', text: `read from the ${DEVNET ? 'devnet ' : ''}program just now: it is final. no key can replace it.`, href: ex('address', DEP.programId) };
    // a key that can replace the program is a warning, not a pass: amber, in simple mode too
    return { ok: 'warn', m: `${a.slice(0, 4)}…${a.slice(-4)}`, s: 'upgradeable · one key', text: `read from the ${DEVNET ? 'devnet ' : ''}program just now: one key can replace it, ${a.slice(0, 4)}…${a.slice(-4)}.${DEVNET ? ' the mainnet policy is posted at launch.' : ''}`, href: ex('address', a) };
  },
};

// the market's safety rows, read from the coin's own mint once it exists (mainnet only): who can mint
// more, who can freeze accounts, and how much the ten biggest wallets hold, the calm pool left out
export async function mintFacts(root = document) {
  if (DEVNET || !DEP.mintA) return;
  const set = (k, txt, href) => {
    const b = root.querySelector(`[data-fact="${k}"] b`);
    if (!b) return;
    if (href) { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = txt; b.replaceChildren(a); } else b.textContent = txt;
  };
  // from the launch record, no read needed: the team's wallet and where else the coin trades
  const set0 = (b, txt, href) => { if (!b) return; if (href) { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = txt; b.replaceChildren(a); } else b.textContent = txt; };
  if (DEP.teamWallet) set('team', `${DEP.teamWallet.slice(0, 4)}…${DEP.teamWallet.slice(-4)}`, ex('address', DEP.teamWallet));
  set0(root.querySelector('b[data-fact="venues"]'), DEP.graduated ? 'pumpswap ↗' : 'the pump.fun curve ↗', PUMP_URL);
  for (const k of ['mint', 'freeze', 'top10']) set(k, 'reading the chain…');
  try {
    const d = b64((await acct(DEP.mintA)).data[0]);
    const key = (o) => (d[o] === 1 ? bs58(d.slice(o + 4, o + 36)) : null);
    const mint = key(0), freeze = key(46);
    set('mint', mint ? `${mint.slice(0, 4)}…${mint.slice(-4)} can mint more` : 'none: no one can mint more', mint ? ex('address', mint) : null);
    set('freeze', freeze ? `${freeze.slice(0, 4)}…${freeze.slice(-4)} can freeze` : 'none: no one can freeze', freeze ? ex('address', freeze) : null);
    const locked = /^none/.test(DEP.launch?.upgrade || '');
    set0(root.querySelector('b[data-fact="safe"]'), [mint ? 'mint on' : 'no mint', freeze ? 'freeze on' : 'no freeze', locked ? 'program locked' : 'program upgradeable'].join(' · '));
    // the 20 largest coin accounts, less any held by a program rather than a person: the calm pool,
    // the pump.fun curve, and after graduation the pumpswap pool. a person's wallet belongs to the
    // system program; a pool's or curve's owner is a program account, or no account at all
    const skip = new Set([DEP.vaultA, ...(DEP.pump?.curveAtas || [])].filter(Boolean));
    const cand = (await rpc('getTokenLargestAccounts', [DEP.mintA, { commitment: 'confirmed' }])).value.filter((x) => !skip.has(x.address)).slice(0, 20);
    let big = cand;
    try {
      const tas = (await rpc('getMultipleAccounts', [cand.map((x) => x.address), { encoding: 'base64', commitment: 'confirmed' }])).value;
      const ownerOf = cand.map((x, i) => (tas[i] ? bs58(b64(tas[i].data[0]).slice(32, 64)) : null));
      const uniq = [...new Set(ownerOf.filter(Boolean))];
      const os = (await rpc('getMultipleAccounts', [uniq, { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'confirmed' }])).value;
      // a person's wallet: owned by the system program, or not on chain at all (no SOL left), which is the same
      const person = new Set(uniq.filter((o, i) => !os[i] || os[i].owner === '11111111111111111111111111111111'));
      big = cand.filter((x, i) => person.has(ownerOf[i]));
    } catch {}
    big = big.slice(0, 10);
    const supply = Number(DEP.supplyA) / 10 ** Number(DEP.decimalsA ?? 6);
    const top = big.reduce((s, x) => s + Number(x.uiAmount || 0), 0) / supply;
    set('top10', `${(top * 100).toFixed(1)}% of supply (${DEP.graduated ? 'pools' : 'pools and the pump.fun curve'} left out)`, `https://explorer.solana.com/address/${DEP.mintA}/largest`);
  } catch {
    // whatever wasn't read says so, with the place to look
    for (const k of ['mint', 'freeze', 'top10']) if (/^reading/.test(root.querySelector(`[data-fact="${k}"] b`)?.textContent || '')) set(k, 'not read just now. see the explorer ↗', ex('address', DEP.mintA));
    const s = root.querySelector('b[data-fact="safe"]');
    if (s?.textContent === 'posted at launch') s.textContent = 'not read just now';
  }
}

// the governance box's addresses, read from the chain
function setKey(id, a, none) {
  const e = document.getElementById(id);
  if (!e) return;
  if (a) { e.textContent = `${a.slice(0, 4)}…${a.slice(-4)}`; e.href = ex('address', a); e.title = a; }
  else { e.textContent = none || '·'; e.removeAttribute('href'); }
}
function keys(st) { setKey('gov-fee-key', st.authority); }

// a version waiting in public: its number, how long until it applies, and its quiet fee against today's
export async function pendingVersion() {
  const st = decodePool(b64((await acct(DEP.pool)).data[0]));
  if (!st.pending) return null;
  const [slot, sec] = await Promise.all([rpc('getSlot', [{ commitment: 'confirmed' }]), slotSec()]);
  const now = decode(st.genome), next = decode(st.pending.genome);
  // the chain's own clock, measured (mainnet runs near 0.2 s a slot, not the nominal 0.4)
  const left = Math.max(0, Number(st.pending.eta) - Number(slot));
  return {
    n: st.generation + 2, eta: Number(st.pending.eta), left,
    at: Date.now() + left * sec * 1000,
    quietNow: feeOf(now, 0, 0, 'a2b'), quietNext: feeOf(next, 0, 0, 'a2b'), cap: next.feeMax, devnet: DEVNET,
  };
}

export function proofTiles(root, { onLock } = {}) {
  const tiles = [...root.querySelectorAll('[data-check]')];
  tiles.forEach((li, i) => {
    const r = li.querySelector('.pt-r'), v = li.querySelector('.pt-v'), m = li.querySelector('.pt-m');
    li.classList.add('run');
    const t0 = performance.now();
    setTimeout(async () => {
      let res;
      try { res = await checks[li.dataset.check](); } catch { res = { ok: null, text: 'could not reach the chain just now. the full checks are on the proof page.', href: '/proof' }; }
      const wait = Math.max(0, 900 + i * 350 - (performance.now() - t0));
      setTimeout(() => {
        li.classList.remove('run');
        li.classList.add(res.ok === 'warn' ? 'warn' : res.ok ? 'ok' : res.ok === false ? 'bad' : 'off');
        r.textContent = res.ok === false && res.bad ? res.bad : res.text;
        if (m) {
          // pro mode reads the raw value; simple mode the same fact in plain words
          const raw = res.m || (res.ok === null ? 'offline' : '·');
          if (res.s) { const a = document.createElement('span'), b = document.createElement('span'); a.className = 'pro-only'; b.className = 'simple-only'; a.textContent = raw; b.textContent = res.s; m.replaceChildren(a, b); } else m.textContent = raw;
        }
        onLock?.(i, res.ok);
        if (res.href) { v.href = res.href; if (/^https?:/.test(res.href)) { v.rel = 'noopener'; v.target = '_blank'; } }
      }, wait);
    }, i * 250);
  });
}
