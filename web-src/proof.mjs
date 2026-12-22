// calm's /proof page: every line is checked in the browser against the chain, through the site's relay.
//   the code on chain   SHA-256 of the program's bytes (as `solana-verify get-program-hash` computes it)
//                       against the hash of the published build
//   the fee rule        read from the pool account, decoded with the same code the site quotes with
//   its certificate     SHA-256 of /source/v<N>.lean against the hash the pool stores beside the rule
//   the cap, the waiting period, every version so far: read from the pool account
import { decodePool, base58 as bs58 } from '../client/state.mjs';
import { decode, feeOf, MAX_FEE } from '../client/math.mjs';
import { config, demoLabel, slotSec } from './ui.mjs';
import { feePct } from './fee-format.mjs';
import { mainnetStrip } from './mainnet-strip.mjs';
import { proofNav } from './proof-nav.mjs';
import { caCopy } from './launch.mjs';
import { menus } from './chrome.mjs';
import { applySite } from './site.mjs';

// the owner's recorded launch facts (upgrade policy, team shares) fill their slots here too
menus();
applySite();
proofNav();
caCopy();

// read first and on its own: the devnet checks below never wait on mainnet, nor mainnet on them
mainnetStrip(document.getElementById('mn-strip'));

config().then(({ demo }) => demoLabel(demo, 'demo data: the home page replays real trades from another solana memecoin through calm\u2019s fee rule. the checks on this page are not a demo: they read the chain, live.'));

/* global __CALM_DEPLOYMENT__, __CALM_PROGRAM__ */
const DEP = __CALM_DEPLOYMENT__;
const BUILD = __CALM_PROGRAM__;
const RPC = `${location.origin}/api/rpc`;
const DEVNET = DEP.cluster === 'devnet';
const $ = (id) => document.getElementById(id);
const ex = (kind, a) => `https://explorer.solana.com/${kind}/${a}${DEVNET ? '?cluster=devnet' : ''}`;
const pct = (ppm) => feePct(ppm, 2);
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));
let SEC = 0.4;
slotSec().then((s) => (SEC = s));
const mins = (slots) => { const m = (Number(slots) * SEC) / 60; return m < 90 ? `about ${Math.round(m)} minutes` : `about ${(m / 60).toFixed(1)} hours`; };

let id = 0;
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

// put text and links into a line without innerHTML for anything read from chain
function line(el, parts) {
  el.replaceChildren();
  for (const p of parts) {
    if (typeof p === 'string') el.append(p);
    else if (p.href) { const a = document.createElement('a'); a.href = p.href; a.textContent = p.text; if (/^https?:/.test(p.href)) a.rel = 'noopener'; el.append(a); }
    else { const s = document.createElement(p.tag || 'span'); if (p.cls) s.className = p.cls; s.textContent = p.text; el.append(s); }
  }
}
const ok = (t) => ({ cls: 'ok', text: `✓ ${t}` });
const bad = (t) => ({ cls: 'bad', text: `✗ ${t}` });
const mono = (t) => ({ tag: 'code', text: t });
const br = () => ({ tag: 'br', text: '' });

$('net').textContent = DEVNET ? 'devnet' : 'mainnet';

async function program() {
  const el = $('f-program');
  const acc = await rpc('getAccountInfo', [DEP.programId, { encoding: 'base64', commitment: 'confirmed' }]);
  const pd = acc?.value ? b64(acc.value.data[0]) : null;
  if (!pd || pd.length < 36) return line(el, [bad('program not found')]);
  // the program account points at its ProgramData account (bytes 4..36)
  const pdAddr = bs58(pd.slice(4, 36));
  const data = b64((await rpc('getAccountInfo', [pdAddr, { encoding: 'base64', commitment: 'confirmed' }])).value.data[0]);
  let bytes = data.subarray(45);
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  const h = await sha(bytes.subarray(0, end));
  const auth = data[12] === 1 ? bs58(data.subarray(13, 45)) : null;
  line(el, [
    h === BUILD.executableHash ? ok('the code on chain matches the build hash posted here') : bad('the code on chain differs from the build hash posted here'), br(),
    'program ', { href: ex('address', DEP.programId), text: DEP.programId }, br(),
    'hash ', mono(h),
  ]);
  line($('f-upgrade'), auth
    ? [`on ${DEVNET ? 'devnet' : 'mainnet'}, read live: key `, { href: ex('address', auth), text: `${auth.slice(0, 4)}…${auth.slice(-4)}` }, '. it can still replace the program.']
    : [ok(`on ${DEVNET ? 'devnet' : 'mainnet'}, read live: none. the program is locked and can't be changed.`)]);
}

async function pool() {
  SEC = await slotSec();
  const acc = await rpc('getAccountInfo', [DEP.pool, { encoding: 'base64', commitment: 'confirmed' }]);
  const st = decodePool(b64(acc.value.data[0]));
  const g = decode(st.genome);
  const v = st.generation + 1;
  const ruleHex = hex(st.genome);
  const fk = st.authority;
  line($('f-feekey'), ['read live from the pool: ', { href: ex('address', fk), text: `${fk.slice(0, 4)}…${fk.slice(-4)}` }, '.']);
  const pl = $('f-pool-link'); pl.href = ex('address', DEP.pool); pl.target = '_blank';
  line($('f-rule'), [
    `version ${v}: ${pct(feeOf(g, 0, 0, 'a2b'))} when calm, up to ${pct(g.feeMax)} in a panic.`, br(),
    'pool ', { href: ex('address', DEP.pool), text: DEP.pool }, br(),
    'rule ', mono(ruleHex),
  ]);
  // the certificate: the file served here must hash to what the pool stores
  const all = $('f-certs');
  if (all && v > 1) line(all, Array.from({ length: v }, (_, i) => [{ href: `/source/v${i + 1}.lean`, text: `v${i + 1}` }, i + 1 < v ? ' · ' : '']).flat());
  const certEl = $('f-cert');
  try {
    const r = await fetch(`/source/v${v}.lean`, { cache: 'no-store' });
    if (!r.ok) throw new Error('missing');
    const h = await sha(await r.arrayBuffer());
    line(certEl, [
      h === st.cert ? ok(`v${v}.lean is the certificate the pool stores`) : bad(`v${v}.lean does not match the pool's certificate`), br(),
      { href: `/source/v${v}.lean`, text: `v${v}.lean` }, ' sha-256 ', mono(h), br(),
      'checked with lean 4 (', mono('lake build'), '): the rule decodes, every swap keeps the pool whole, and the fee stays inside its range.',
    ]);
  } catch { line(certEl, ['on chain: ', mono(st.cert), br(), bad('certificate file not found here')]); }
  line($('f-cap'), [
    g.feeMax <= MAX_FEE ? ok(`this rule tops out at ${pct(g.feeMax)}`) : bad(`this rule tops out at ${pct(g.feeMax)}`), br(),
    'the program refuses any rule above 10%, and the proof shows no swap can charge more than the rule allows.',
  ]);
  const wait = $('f-wait');
  if (st.pending) {
    const pg = decode(st.pending.genome);
    line(wait, [`every new rule waits ${st.timelock} slots (${mins(st.timelock)}) in public first.`, br(),
      `waiting now: version ${v + 1} (${pg ? `${pct(pg.feeMin)} to ${pct(pg.feeMax)}` : 'does not decode'}), live from slot ${st.pending.eta}.`]);
  } else line(wait, [`every new rule waits ${st.timelock} slots (${mins(st.timelock)}) in public before it goes live. nothing is waiting now.`]);
  const hist = [...st.history].sort((a, b) => b.generation - a.generation);
  const parts = [`v${v} live since slot ${st.activeSince}`];
  for (const x of hist) if (x.generation !== st.generation) parts.push(br(), `v${x.generation + 1} from slot ${x.slot}, certificate ${x.cert.slice(0, 12)}…`);
  line($('f-history'), parts);
}

const fail = (el) => () => line($(el), [bad('could not reach the chain. reload to try again.')]);
program().catch(() => { fail('f-program')(); fail('f-upgrade')(); });
pool().catch(() => { for (const k of ['f-rule', 'f-cert', 'f-cap', 'f-wait', 'f-history', 'f-feekey']) fail(k)(); });
