// "mainnet · before launch": the program goes live on mainnet before the coin, and this strip reads it
// in the visitor's browser, through the site's read-only mainnet relay, while the rest of the site
// still runs on devnet. It also pre-commits the launch rule: the certificate hash the pool will open on.
// Three states, never a guess: not deployed (the relay answered, the account is empty), deployed (and
// what it found), or can't read (the relay failed: retry, claim nothing). On a mainnet build the full
// proof takes over and the strip retires.
import { base58 as bs58 } from '../client/state.mjs';

/* global __CALM_DEPLOYMENT__ */
export const MAINNET_RPC = '/api/rpc-mainnet';
export const LAUNCH_RULE = '/data/launch-rule.json';
export const CERT_HREF = '/source/lean/Certs/Mainnet/Gen0000.lean';
const RETRY_MS = 15_000;
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const short = (a, n = 4, m = 4) => `${a.slice(0, n)}…${a.slice(-m)}`;
export const exAddr = (a) => `https://explorer.solana.com/address/${a}`;

// one read through the mainnet relay's cached GET queries (?q=program | programdata | samples): it
// serves only the calm program, its ProgramData account and slot timing. Throws on any failure, so a
// failure is never read as "empty".
export function relay(fetchFn = fetch, url = MAINNET_RPC, { programId: program, programData } = {}) {
  return async (method, params) => {
    const q = method === 'getRecentPerformanceSamples' ? 'samples' : method === 'getAccountInfo' && params[0] === program ? 'program' : method === 'getAccountInfo' && params[0] === programData ? 'programdata' : null;
    if (!q) throw new Error(`the relay does not serve ${method}`);
    const r = await fetchFn(`${url}?q=${q}`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`relay ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'rpc error');
    if (!('result' in j)) throw new Error('no result');
    return j.result;
  };
}

// the launch facts the build publishes (web/data/launch-rule.json), in the shape the strip reads
export const launchRule = (j) => (j && j.certificate?.sha256 ? { sha256: j.certificate.sha256, certPath: j.certificate.path || CERT_HREF, executableHash: j.program?.executableHash, programId: j.programId, programData: j.programData } : null);

// what mainnet holds for the program: { state: 'none' } or { state: 'live', slot, time, hash, hashOk, key }
// (the same hash the devnet "code" check takes: the programdata bytes after its 45-byte header, trailing
// zeros cut). Anything it can't read throws.
export async function readMainnet(rpc, { program, executableHash, sha256, now = Date.now }) {
  const acct = async (a) => (await rpc('getAccountInfo', [a, { encoding: 'base64', commitment: 'confirmed' }]))?.value ?? null;
  const p = await acct(program);
  if (!p) return { state: 'none' };
  if (!executableHash) throw new Error('no published build hash to compare with');
  const pd = b64(p.data[0]);
  if (pd.length < 36) throw new Error('not an upgradeable program');
  const d = await acct(bs58(pd.slice(4, 36)));
  if (!d) throw new Error('no program data');
  const data = b64(d.data[0]);
  let slot = 0n;
  for (let i = 11; i >= 4; i--) slot = (slot << 8n) | BigInt(data[i]);
  const key = data[12] === 1 ? bs58(data.slice(13, 45)) : null;
  const bytes = data.subarray(45);
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  const hash = hex(await sha256(bytes.subarray(0, end)));
  // when: the deploy slot dated by mainnet's own recent slot rate (the relay serves no block times)
  let time = null;
  try {
    const ss = await rpc('getRecentPerformanceSamples', [30]);
    const slots = ss.reduce((a, x) => a + x.numSlots, 0), secs = ss.reduce((a, x) => a + x.samplePeriodSecs, 0);
    if (ss.length && slots > 0) time = Math.round(now() / 1000 - ((ss[0].slot - Number(slot)) * secs) / slots);
  } catch { /* the date is a nicety: the slot stands in */ }
  return { state: 'live', slot: Number(slot), time, hash, hashOk: hash === executableHash.toLowerCase(), key };
}

const day = (t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).toLowerCase();

// the lines to show, for a read (or an error) and the launch rule. Each line: cls (ok | warn | bad |
// off | wait), pro (the full sentence), simple (one short line), and optional href / copy.
export function stripModel(read, rule, program) {
  const lines = [];
  if (!read) lines.push({ cls: 'wait', pro: 'reading mainnet…', simple: 'reading mainnet…' });
  else if (read.state === 'error') lines.push({ cls: 'off', pro: "can't read mainnet right now · retrying", simple: "can't read mainnet right now · retrying" });
  else if (read.state === 'none') lines.push({ cls: 'off', pro: `the mainnet program goes live before the coin, at ${short(program, 7)}. this line turns green when it does.`, simple: 'mainnet program: not deployed yet', href: exAddr(program), link: 'explorer' });
  else {
    const when = read.time ? `deployed ${day(read.time)}` : `deployed at slot ${read.slot.toLocaleString('en')}`;
    lines.push(read.hashOk
      ? { cls: 'ok', pro: `✓ program on mainnet · ${when} · byte for byte the published build`, simple: '✓ program on mainnet · matches the published build', href: exAddr(program), link: 'explorer' }
      : { cls: 'bad', pro: `✗ program on mainnet · ${when} · its bytes (${read.hash.slice(0, 10)}…) differ from the published build`, simple: '✗ program on mainnet · differs from the published build', href: exAddr(program), link: 'explorer' });
    lines.push(read.key
      ? { cls: 'warn', pro: `! upgrade key: ${read.key} · the team's launch wallet until the policy is posted`, simple: `! upgrade key: ${short(read.key)} · team launch wallet`, href: exAddr(read.key), link: 'explorer' }
      : { cls: 'ok', pro: '✓ upgrade key: none · the program is final, no key can replace it', simple: '✓ final · no key can replace it' });
  }
  if (rule?.sha256) {
    const h = rule.sha256.toLowerCase();
    lines.push({ cls: 'rule', pro: `launch rule, version 1: certificate sha256 ${short(h, 8)} · the pool opens on exactly this rule. once it opens, compare this with the hash the pool stores.`, simple: `launch rule v1 · sha256 ${short(h, 8)}`, copy: h, href: rule.certPath || CERT_HREF, link: 'certificate' });
  }
  return lines;
}

/* ── the page side ─────────────────────────────────────────────────────── */
function lineEl(l, i) {
  const li = document.createElement('li');
  li.className = `mn-l mn-${l.cls}`;
  const pro = document.createElement('span'), simple = document.createElement('span');
  pro.className = 'pro-only'; simple.className = 'simple-only';
  pro.textContent = l.pro; simple.textContent = l.simple;
  li.append(pro, simple);
  if (l.copy) {
    // the hash is tap-to-copy in either mode; pro also gets a labelled button
    const full = document.createElement('code');
    full.id = `mn-copy-${i}`; full.className = 'mn-hash pro-only'; full.textContent = l.copy;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn glass sm mn-copy'; b.textContent = 'copy hash';
    b.setAttribute('aria-label', 'copy the full certificate hash');
    b.onclick = async () => { try { await navigator.clipboard.writeText(l.copy); b.textContent = 'copied ✓'; } catch { b.textContent = 'select it and copy'; } setTimeout(() => (b.textContent = 'copy hash'), 1600); };
    simple.setAttribute('role', 'button'); simple.tabIndex = 0; simple.title = 'tap to copy the full hash';
    simple.onclick = b.onclick; simple.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.onclick(); } };
    li.append(' ', full, ' ', b);
  }
  if (l.href) { const a = document.createElement('a'); a.href = l.href; a.textContent = `${l.link} →`; a.className = 'mn-a'; if (/^https:/.test(l.href)) { a.target = '_blank'; a.rel = 'noopener'; } li.append(' ', a); }
  return li;
}

export function mainnetStrip(root, { dep = typeof __CALM_DEPLOYMENT__ === 'undefined' ? {} : __CALM_DEPLOYMENT__, fetchFn = fetch } = {}) {
  if (!root) return;
  // a mainnet build has the full proof: the pre-launch strip retires
  if (dep.cluster === 'mainnet') { root.remove(); return; }
  root.hidden = false;
  const list = root.querySelector('.mn-list');
  let rule = null, program = dep.programId, read = null;
  const paint = () => list.replaceChildren(...stripModel(read, rule, program).map(lineEl));
  paint();
  const go = async () => {
    try {
      if (!rule) { const r = await fetchFn(LAUNCH_RULE, { cache: 'no-cache' }); if (r.ok) { rule = launchRule(await r.json()); program = rule?.programId || program; } }
    } catch { /* the rule line waits for the next try */ }
    try {
      if (!rule) throw new Error('no launch facts yet');
      read = await readMainnet(relay(fetchFn, MAINNET_RPC, rule), { program, executableHash: rule.executableHash, sha256: (b) => crypto.subtle.digest('SHA-256', b) });
    } catch { read = { state: 'error' }; }
    paint();
    root.dataset.state = read.state;
    if (read.state === 'error' || !rule) setTimeout(go, RETRY_MS);
  };
  go();
}
