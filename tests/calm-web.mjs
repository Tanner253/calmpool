// Checks on the built calm site (web/), run after tools/calm-web-build.mjs:
// pages present, copy lowercase and on-brand, no old names or secrets anywhere it serves, the
// browser talks only to its own origin, the certificate served is the one the pool stores, and the
// mark is the flat horizon line.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
let fails = 0;
const check = (cond, what) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(WEB).filter((p) => !p.includes(`${join('web', '.vercel')}`));
const text = files.filter((p) => /\.(html|js|css|json|svg|txt|lean|toml)$|lean-toolchain$/.test(p));

for (const page of ['index.html', 'how.html', 'arena.html', 'lock-calculator.html', 'proof.html', '404.html']) check(existsSync(join(WEB, page)), `page ${page}`);
for (const a of ['assets/home.js', 'assets/proof.js', 'assets/calm.css', 'assets/mark.svg', 'assets/og.png', 'api/rpc.js', 'source/v1.lean', 'source/lean/index.html']) check(existsSync(join(WEB, a)), `file ${a}`);

// nothing served names the old project, a paid endpoint, a local address or a key
const bad = [[/eidos/i, 'the old name'], [/helius/i, 'a paid RPC host'], [/api[-_]?key=/i, 'an API key'], [/localhost|127\.0\.0\.1/, 'a local address'], [/BEGIN [A-Z ]*PRIVATE KEY/, 'a private key']];
for (const p of text) {
  // library literals that are not endpoints: rpc-websockets' default URL, the URL parser's "localhost",
  // and, in the functions with the Blob client (tree, challenge), @vercel/blob's check for a local dev Blob server
  let s = readFileSync(p, 'utf8').replaceAll('"ws://localhost:8080"', '').replaceAll('==="localhost"', '');
  if (['api/gt/tree.js', 'api/gt/challenge.js'].includes(relative(WEB, p).replaceAll('\\', '/'))) s = s.replaceAll('startsWith("http://localhost")', '');
  for (const [re, what] of bad) if (re.test(s)) check(false, `${relative(WEB, p)} has ${what}`);
}
// no 64-number arrays (a keypair's secret) anywhere served
for (const p of text) if (/\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/.test(readFileSync(p, 'utf8'))) check(false, `${relative(WEB, p)} has a 64-byte array`);
check(true, `${text.length} served text files scanned for old names, endpoints and keys`);

// the copy: lowercase, plain words, none of the retired vocabulary
const visible = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<head>[\s\S]*?<\/head>/, '').replace(/<code[^>]*>[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ');
const retired = [/\bgenome/i, /\bgeneration/i, /post-quantum/i, /ai-evolved/i, /mathematics governs/i, /headroom/i, /\blean\b(?! 4| fro|-svm)/i, /timelock/i];
// "post-quantum" is allowed only inside /proof's #pq and #edgenet sections, scoped there (below)
const scopedOut = (html) => html.replace(/<section[^>]*id="(pq|edgenet)"[\s\S]*?<\/section>/g, '').replace(/<a href="#pq">[^<]*<\/a>/g, '');
for (const page of ['index.html', 'trade.html', 'how.html', 'arena.html', 'lock-calculator.html', 'proof.html', '404.html']) {
  const html = readFileSync(join(WEB, page), 'utf8');
  const v = visible(html);
  check(!/[A-Z]/.test(v.replace(/\$(P27|USFF)\b/g, '')), `${page}: visible copy is lowercase`); // the example coins' tickers are written as they are
  const hit = retired.find((re) => re.test(visible(scopedOut(html))));
  check(!hit, `${page}: no retired words${hit ? ` (found ${hit})` : ''}`);
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] || '';
  check(title && title === title.toLowerCase(), `${page}: title is lowercase`);
}
// on a mainnet build no visible static copy says "devnet": devnet-only copy carries data-net="devnet"
// (hidden when the build's cluster differs) or sits in the demo note (hidden at launch). the one exception is
// the staking preview's way in, data-stake-preview: the owner opened it to users on 2026-12-21 and it must say devnet
const drop = (html, attr) => {
  const open = new RegExp(`<([a-z0-9]+)[^>]*${attr}[^>]*>`, 'i');
  for (let m; (m = open.exec(html));) {
    const tag = m[1], re = new RegExp(`<${tag}\\b[^>]*>|</${tag}>`, 'gi');
    re.lastIndex = m.index + m[0].length;
    let depth = 1, end = html.length;
    for (let t; depth && (t = re.exec(html));) { depth += t[0][1] === '/' ? -1 : 1; if (!depth) end = t.index + t[0].length; }
    html = html.slice(0, m.index) + html.slice(end);
  }
  return html;
};
for (const page of ['index.html', 'how.html', 'arena.html', 'proof.html', 'trade.html', '404.html']) {
  const v = visible(drop(drop(drop(readFileSync(join(WEB, page), 'utf8'), 'data-net="devnet"'), 'data-demo-label'), 'data-stake-preview'));
  check(!/devnet/.test(v), `${page}: no "devnet" in static copy a mainnet build shows`);
}
const how = visible(readFileSync(join(WEB, 'how.html'), 'utf8'));
check(/caps the fee at 10%/.test(how) && /proven/.test(how), 'how: the 10% cap, proven');
check(/stays in the pool/.test(how), 'how: the fee stays in the pool');
check(/no tax/.test(how), 'how: the token has no tax');
check(/waiting period/.test(how), 'how: new rules wait in public');

// earning: #liquidity leads with the add card beside the tank, then four steps, the calculator, and one
// "what can go wrong" (closed by default, with the impermanent-loss chart); every caveat appears once
{
  const idx = readFileSync(join(WEB, 'index.html'), 'utf8');
  const liq = idx.slice(idx.indexOf('id="liquidity"'), idx.indexOf('</section>', idx.indexOf('id="liquidity"')));
  const closed = [...liq.matchAll(/<details(?![^>]*\bopen\b)[^>]*>[\s\S]*?<\/details>/g)].map((m) => m[0]).join('');
  for (const s of ['grow the pool with us', 'grow the pool in four steps', 'not a forecast', "holding $calm alone doesn't", 'how much can i earn?']) check(liq.includes(s) && !closed.includes(s), `#liquidity: "${s}", in view`);
  check(liq.indexOf('id="depcard"') < liq.indexOf('id="lp-steps"') && liq.indexOf('id="liq-h"') < liq.indexOf('id="depcard"'), '#liquidity: the headline, then the add card, before the steps');
  check((liq.match(/<li class="glass"><svg class="e-ic"/g) || []).length === 4, '#liquidity: four step tiles with icons');
  check(/<input class="e-range" type="range" id="c-in"/.test(liq) && /id="c-share"/.test(liq), '#liquidity: the calculator has a slider and your share');
  check(/id="c-cut">·<\/span><span data-demo-label hidden> \(demo\)/.test(liq) && /id="lp-fees24">·<\/span><span data-demo-label hidden> \(demo\)/.test(liq), '#liquidity: the calculator\'s fee numbers carry "(demo)" in demo');
  check(/<details class="glass e-risk reveal" id="lp-risk">\s*<summary><span class="e-sum">what can go wrong<\/span>/.test(liq), '#liquidity: one "what can go wrong", closed by default');
  check(/id="il-in"/.test(liq) && /id="il-chart"/.test(liq) && /id="il-lp">−29%/.test(liq) && /id="il-hold">−25%/.test(liq), '#liquidity: the impermanent-loss chart starts at −50% (−29% vs −25%)');
  const v = visible(liq);
  for (const c of ['not a forecast', 'locked since 2026-12-20', 'paid in $calm', '0.01% to 10%', 'posted at launch', 'worth less than you put in', 'nothing to claim', 'no withdraw fee', 'impermanent']) {
    const n = v.split(c).length - 1;
    check(n <= 1 && (n === 1 || c === 'impermanent'), `#liquidity: "${c}" said once (${n})`);
  }
  // the mission paragraph stays word for word; the only addition is the seed line, shown when holder rewards are off
  const mission = idx.match(/<p class="fb fb-body fb-room"[\s\S]*?<\/p>/)?.[0] || '';
  const seed = mission.match(/<span data-no-holder-rewards>([^<]*)<\/span>/)?.[1] || '';
  check(createHash('sha256').update(mission.replace(/<span data-no-holder-rewards>[^<]*<\/span>/, '')).digest('hex') === '827214ad31a6659271c2081180a5df7a6c22e96d280fa17d2a018176f9bc16ac', 'the mission paragraph is unchanged, apart from the seed line');
  check(/the pool starts small/.test(seed) && /creator fees/.test(seed), 'mission: the seed line, for holder rewards off');
  // add · withdraw · your position, open, and nothing "(advanced)"
  check(['data-lp="add"', 'data-lp="out"', 'data-lp="pos"', 'id="out-go"', 'id="dep-go"', 'id="pos-rows"'].every((k) => liq.includes(k)), '#liquidity: add, withdraw and position tabs, with their buttons');
  check(/<details class="glass depcard" id="depcard" open>/.test(liq) && !idx.includes('(advanced)'), '#liquidity: the card is open, no "(advanced)"');
  // no "pays them the most" without "per trade"; every page links to the earning story
  for (const page of ['index.html', 'how.html', 'arena.html', 'trade.html', 'proof.html']) {
    const v = visible(readFileSync(join(WEB, page), 'utf8'));
    check(!/pays (them )?the most(?! per trade)/.test(v), `${page}: "pays the most" only "per trade"`);
    check(/href="(\/)?#liquidity"/.test(readFileSync(join(WEB, page), 'utf8')), `${page}: links to /#liquidity`);
  }
  check(files.some((p) => p.endsWith('.js') && p.includes('assets') && readFileSync(p, 'utf8').includes('you can earn it too.')), 'the tour stops on #liquidity');
}

// credits and claims: each name on /proof, worded as checked (no "first", no endorsement, testing is not proof)
{
  const pf = readFileSync(join(WEB, 'proof.html'), 'utf8'), pv = visible(pf);
  for (const s of ['lean 4', 'lean-svm', 'litesvm', 'agave', 'sha-256', 'wots+', 'winternitz', 'credit is thanks, not endorsement']) check(pv.includes(s), `proof: credits name ${s}`);
  check(/a research build, not the deployed program/.test(pv), 'proof: the lean-svm build is a research build');
  check(/4,281,500 random cases with 0 mismatches/.test(pv) && /strong testing, not a proof/.test(pv), 'proof: the difftest is testing, not proof');
  check(/between 0\.01% and 10%/.test(pv) && /never pays a lower fee/.test(pv) && /never lowers the pool's k/.test(pv), 'proof: limits, direction and k, as proven');
  check(/fee-rule proposals only/.test(pv) && /ed25519/.test(pv), 'proof: the one-time signatures cover fee-rule proposals only');
  // post-quantum, scoped: only in #pq and #edgenet, each saying it covers fee-rule proposals only and
  // that swaps on mainnet stay ed25519; never a blanket "quantum-safe calm", never a "first"
  const sec = (id) => pf.match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`))?.[0] || '';
  const pq = visible(sec('pq')), eg = visible(sec('edgenet'));
  check(/post-quantum signatures, for fee-rule proposals only/.test(pq) && /fee-rule proposals only/.test(pq) && /swaps and wallets use solana's usual ed25519/.test(pq), 'proof #pq: post-quantum scoped to fee-rule proposals; swaps stay ed25519');
  check(/edgenet test cluster, not mainnet/.test(eg) && /temporary/.test(eg) && /raw outputs/.test(eg) && /no mainnet key/.test(eg), 'proof #edgenet: labelled a test cluster, temporary, raw outputs kept');
  check(!retired.filter((re) => re.source !== 'post-quantum').some((re) => re.test(pq + eg)), 'proof #pq, #edgenet: no other retired words');
  check(/placeholder/.test(eg), 'proof #edgenet: the test rule\'s placeholder certificate is disclosed');
  for (const s of ['ML-DSA-44', 'FIPS 204', 'TxV2', 'WOTS+', '4,284', '8,192', '6,250', '110,672', '6010', '6002', 'OwnerMismatch', 'SignatureFailure', 'eff64d27']) check(sec('edgenet').includes(s), `proof #edgenet: says ${s}`);
  const egTx = [...sec('edgenet').matchAll(/href="https:\/\/explorer\.solana\.com\/tx\/([0-9a-f]{64})\?cluster=custom&amp;customUrl=https:\/\/edgenet\.solana\.com"/g)].map((m) => m[1]);
  check(egTx.length >= 12, `proof #edgenet: ${egTx.length} transactions link to the edgenet explorer`);
  const egOut = join(ROOT, 'edgenet', 'results', 'txs.json');
  if (existsSync(egOut)) { const ids = new Set(JSON.parse(readFileSync(egOut, 'utf8')).filter((t) => t.landed).map((t) => t.id)); check(egTx.every((id) => ids.has(id)), 'proof #edgenet: every linked transaction is a landed one from edgenet/results'); }
  for (const page of ['index.html', 'how.html', 'arena.html', 'trade.html', 'proof.html', '404.html']) {
    const v = visible(readFileSync(join(WEB, page), 'utf8'));
    check(!/quantum[- ](safe|proof|secure|resistant) (calm|pool|swaps?|coin|token)|calm is (post-)?quantum|first (post-)?quantum/.test(v), `${page}: no blanket quantum claim`);
    check((v.match(/post-quantum/g) || []).length === (page === 'proof.html' ? (pq.match(/post-quantum/g) || []).length + (eg.match(/post-quantum/g) || []).length + 1 : 0), `${page}: "post-quantum" only in the scoped sections (and their contents link)`);
  }
  // proof navigation: a contents rail listing every section, each with a stable id
  const toc = pf.match(/<nav class="pf-toc"[\s\S]*?<\/nav>/)?.[0] || '';
  const ids = ['program', 'upgrade-key', 'fee-rule', 'exact', 'difftest', 'pq', 'edgenet', 'keys', 'credits'];
  check(ids.every((id) => toc.includes(`href="#${id}"`) && new RegExp(`<section[^>]*id="${id}"`).test(pf)), 'proof: the contents list every section, each with its own id');
  check((pf.match(/<div class="pf-v"><b>verify it yourself<\/b>/g) || []).length >= 8, 'proof: the proof cards end with "verify it yourself"');
  check(files.some((p) => p.endsWith('proof.js') && readFileSync(p, 'utf8').includes('aria-current')), 'proof: the section in view is marked in the contents');
  // claims elsewhere link to their exact section
  for (const [page, anchors] of [['index.html', ['exact', 'f-wait', 'upgrade-key', 'keys', 'fee-rule']], ['how.html', ['exact', 'difftest', 'upgrade-key', 'f-wait']]]) {
    const html = readFileSync(join(WEB, page), 'utf8');
    for (const a of anchors) check(html.includes(`href="/proof#${a}"`), `${page}: links a claim to /proof#${a}`);
  }
  // x: @CalmPool in every header and footer, opening in a new tab
  for (const page of ['index.html', 'how.html', 'arena.html', 'trade.html', 'proof.html', '404.html']) {
    const html = readFileSync(join(WEB, page), 'utf8');
    const top = html.match(/<header class="top"[\s\S]*?<\/header>/)?.[0] || '', foot = html.match(/<footer[\s\S]*?<\/footer>/)?.[0] || '';
    const xa = /<a class="x-top" href="https:\/\/x\.com\/CalmPool" target="_blank" rel="noopener" aria-label="[^"]+"/;
    check(xa.test(top), `${page}: x link in the header`);
    check(/href="https:\/\/x\.com\/CalmPool" target="_blank" rel="noopener">[\s\S]*?@calmpool on x/.test(foot), `${page}: x link in the footer`);
  }
  for (const page of ['index.html', 'how.html', 'arena.html', 'trade.html', 'proof.html', '404.html']) {
    const html = readFileSync(join(WEB, page), 'utf8'), v = visible(html);
    check(!/\bfirst (to |post|quantum|formally|proven|lean|solana|certified|dynamic|directional|ai)|backed by|partnered|always pays more|never shrinks the pool|withdrawal never pays more/.test(v), `${page}: no "first" claims, endorsements or retired overclaims`);
    check(html.includes('href="/proof#credits"'), `${page}: footer credits line`);
  }
}

// the browser may talk to its own origin only
const vj = JSON.parse(readFileSync(join(WEB, 'vercel.json'), 'utf8'));
const csp = vj.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')?.value || '';
check(/connect-src 'self'(;|$)/.test(csp) && /script-src 'self'(;|$)/.test(csp), "CSP: scripts and connections to 'self' only");
check(vj.cleanUrls === true, 'clean URLs (/how, /proof)');
{ // a shared link is served by a function that carries the page: it must be the page as built, and the picture's function must load
  const coin = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump', page = (await import(pathToFileURL(join(WEB, 'api', 'gt', 'replay-page.js')).href)).default;
  const plain = (h) => h.replace(/^<meta (?:property|name)="(?:og:|twitter:)(?:image|image:alt|image:height|title|url)" .*$/gm, '');
  for (const [of, card] of [['replay', `${coin}"`], ['sandwich', `${coin}&amp;of=sandwich"`], ['bag', `${coin}&amp;of=bag"`]]) {
    const res = { setHeader() {}, end(b) { this.body = b; } };
    page({ method: 'GET', url: `/${of}/${coin}`, headers: {} }, res);
    check(res.statusCode === 200 && res.body.includes(`/api/gt/replay-card?mint=${card}`) && plain(res.body) === plain(readFileSync(join(WEB, `${of}.html`), 'utf8')), `/${of}/<coin> is this build's page, with the coin's own preview`);
  }
  check(typeof (await import(pathToFileURL(join(WEB, 'api', 'gt', 'replay-card.js')).href)).default === 'function', 'the preview picture\'s function loads');
}

// the public deployment record: addresses only, and the served certificate is the one on chain
const dep = JSON.parse(readFileSync(join(WEB, 'data', 'deployment.json'), 'utf8'));
check(dep.programId === 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw', 'deployment: the calm program');
// the build serves the certificate of the network it was built for: mainnet's record once it exists
const mnPath = join(WEB, 'data', 'deployment.mainnet.json'), built = existsSync(mnPath) ? JSON.parse(readFileSync(mnPath, 'utf8')) : dep;
const cert = createHash('sha256').update(readFileSync(join(WEB, 'source', 'v1.lean'))).digest('hex');
check(cert === built.gen0Cert, `source/v1.lean hashes to the certificate the pool was opened with (${cert.slice(0, 12)}…)`);
const v1 = readFileSync(join(WEB, 'source', 'v1.lean'), 'utf8');
const { seedOf } = await import('../client/v1.mjs');
check(v1.includes(seedOf(built.cluster).hex), 'source/v1.lean certifies the launch fee rule');

// the mark: a thin flat line below centre, in a circle
const mark = readFileSync(join(WEB, 'assets', 'mark.svg'), 'utf8');
check(/<circle cx="50" cy="50" r="48"/.test(mark) && /d="M10 62 L90 62"/.test(mark), 'mark: flat horizon line in a circle');
for (const page of ['index.html', 'how.html', 'arena.html', 'proof.html']) check(readFileSync(join(WEB, page), 'utf8').includes('d="M10 62 L90 62"'), `${page}: header mark matches`);

// launch: the coin's contract address, pinned. every page shows it in the bar above the header and in
// the footer with a copy button, and the copy code holds it. buying happens here, in the calm pool's own swap;
// pump.fun is only a place to view the coin
{
  const CA = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump', PUMP = `https://pump.fun/coin/${CA}`;
  const src = readFileSync(join(ROOT, 'web-src', 'launch.mjs'), 'utf8');
  check(src.includes(`export const CA = '${CA}';`), 'launch.mjs pins the contract address');
  check(files.some((p) => p.endsWith('.js') && p.includes('assets') && readFileSync(p, 'utf8').includes(CA)), 'the built pages carry the contract address for copying');
  for (const page of ['index.html', 'how.html', 'arena.html', 'trade.html', 'proof.html', '404.html']) {
    const html = readFileSync(join(WEB, page), 'utf8');
    const bar = html.match(/<div class="launch-bar"[\s\S]*?<\/div><p class="lb-demo"/)?.[0] || '', foot = html.match(/<footer[\s\S]*?<\/footer>/)?.[0] || '';
    const cas = [...html.matchAll(/\b[1-9A-HJ-NP-Za-km-z]{32,44}pump\b/g)].map((m) => m[0]);
    check(cas.length > 0 && cas.every((c) => c === CA), `${page}: every pump address on the page is exactly the ca`);
    check(bar.includes(`<code class="lb-v" data-ca-full>${CA}</code>`) && /data-copy-ca/.test(bar) && html.indexOf('launch-bar') < html.indexOf('<header class="top"'), `${page}: the ca and a copy button above the header`);
    check(foot.includes(`<code data-ca-full>${CA}</code>`) && /data-copy-ca/.test(foot), `${page}: the ca and a copy button in the footer`);
    const top = html.match(/<header class="top"[\s\S]*?<\/header>/)?.[0] || '';
    const here = page === 'index.html' ? 'href="#swap" data-open-swap' : page === 'trade.html' ? 'href="#swap"' : 'href="/trade#swap"';
    check(top.includes(`<a class="btn sm primary${page === 'index.html' ? ' mag' : ''}" ${here}>buy $calm</a>`), `${page}: "buy $calm" in the header opens the swap here`);
    const buys = [...html.matchAll(/<(a|button)\b[^>]*>(?:(?!<\/\1>)[\s\S])*?buy (?:\$calm|here)/g)].map((m) => m[0]);
    check(buys.length > 1 && buys.every((b) => b.includes(here) && !b.includes('pump.fun')), `${page}: all ${buys.length} buy links open the in-house swap`);
    const pumps = [...html.matchAll(/<a\b[^>]*pump\.fun\/coin[^>]*>([^<]*)</g)].map((m) => m[1]);
    check(pumps.length >= 2 && pumps.every((t) => t === 'view on pump.fun ↗') && pumps.every(() => true) && [...html.matchAll(/<a\b[^>]*pump\.fun\/coin[^>]*>/g)].every((m) => m[0].includes(`href="${PUMP}"`) && m[0].includes('target="_blank"')), `${page}: pump.fun links only say view on pump.fun, in a new tab`);
    check(!/buy on pump\.fun/i.test(html), `${page}: nothing says buy on pump.fun`);
    check(/<p class="lb-demo" data-demo-label hidden>[^<]*calm's pool opens shortly; the live market replaces this replay\.<\/p>/.test(html), `${page}: the demo says the live market replaces the replay`);
  }
}

// the proof trail on a version card: every step in order, each from data, none hard-coded
{
  const { trailOf } = await import('../web-src/versions.mjs');
  const idx = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  check(/id="vd-trail"/.test(idx), 'index: the version card has a proof trail slot');
  const tx = (p) => (p + 'x'.repeat(88)).slice(0, 88);
  const v2 = { version: 2, status: 'live', proof: { cert: { path: '/source/v2.lean', sha256: 'f1'.repeat(32) }, proposed: { tx: tx('pp'), slot: 1, wotsKey: 0 }, timelock: { slots: 2250 }, activated: { tx: tx('aa'), slot: 483990815, slotsAfterEta: 9, manual: null }, firstSwap: { tx: tx('ss'), slot: 2, feePpm: 904 } } };
  const t2 = trailOf(v2);
  check(t2.map((x) => x.k).join('|') === 'certificate|proposed|public wait|switched on|first swap priced by it', 'trail: five steps in order');
  check(t2.every((x) => x.done && x.href), 'trail: a full record links every step');
  check(/wots\+ key 0/.test(t2[1].v) && /483,990,815/.test(t2[3].v) && /9 slots after the wait/.test(t2[3].v) && !/manual/.test(t2[3].v) && /0\.0904% fee · fee_ppm 904/.test(t2[4].v), 'trail: key, slot and fee read from the record');
  const bare = trailOf({ version: 3, status: 'proposed' });
  check(bare.filter((x) => x.done).length === 1 && bare.every((x) => x.k === 'certificate' || !x.href || x.href.startsWith('/proof')), 'trail: a version still waiting shows its later steps as to come');
  check(trailOf({ version: 1, status: 'retired' }).map((x) => x.k).join('|') === 'certificate|opened with the pool|first swap priced by it', 'trail: version 1 opened with the pool');
  check(trailOf({ status: 'tested' }).length === 0, 'trail: only shipped versions have one');
  const words = [t2, bare].flat().flatMap((x) => [x.k, x.short, x.sub, x.v]).join(' ');
  check(!/timelock|\blean\b(?! 4| fro|-svm)|generation|genome/i.test(words.replace(/v\d+\.lean/g, '')), 'trail: no retired words');
}

// the gate's record under the tree: counts from the cycles, structured gate fields win over the note
{
  const { gateRecord, gateOf } = await import('../web-src/versions.mjs');
  const idx = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  check(/id="gate"[^>]*hidden/.test(idx) && /id="gate-body"/.test(idx), 'index: the gate record has its slot, hidden until real data');
  const trunk = [{ id: 'a', version: 1, status: 'retired' }, { id: 'b', version: 2, status: 'live', proof: { proposed: { tx: 'T'.repeat(88) } } }];
  const t0 = Date.parse('2026-12-21T00:00:00Z');
  const cyc = (n, live, extra) => ({ cycle: n, started: new Date(t0 + (n - 1) * 7200e3).toISOString(), finished: new Date(t0 + (n - 1) * 7200e3 + 120e3).toISOString(), live, evaluated: 1000 + n, ...extra });
  const cycles = [cyc(1, 'a', { outcome: 'proposed', shipped: 2 }), cyc(2, 'b', { outcome: 'rejected', note: 'held out 11.49 vs live 11.16 bps/day; needs +1' }), cyc(3, 'b', { outcome: 'rejected', gate: { scored: 1500, train: { best: 22, live: 20 }, heldOut: { best: 13, live: 13.3 }, margin: 1, verdict: 'rejected' } })];
  const rec = gateRecord(cycles, trunk, t0 + 2 * 7200e3 + 600e3);
  check(rec.version === 2 && rec.searches === 2 && rec.challengers === 1002 + 1003, 'gate: live version, searches it held, challengers summed');
  check(rec.nextMin === 110, 'gate: next search 2 hours after the last began (the loop\'s beat since 2026-12-21)');
  check(gateRecord(cycles, trunk, t0 + 10 * 7200e3).nextMin === null, 'gate: no next-search promise when the loop is resting');
  const g2 = gateOf(cycles[1], trunk), g3 = gateOf(cycles[2], trunk), g1 = gateOf(cycles[0], trunk);
  check(g2.heldBest === 11.49 && g2.heldLive === 11.16 && g2.margin === 1 && g2.liveV === 2, 'gate: a note-only record still reads');
  check(g3.scored === 1500 && Math.abs(g3.trainGain - 10) < 1e-9 && g3.heldBest === 13, 'gate: structured gate fields win');
  check(gateOf({ cycle: 9, finished: 'x', gate: { verdict: 'held', heldOut: { best: 1, live: 2 }, margin: 1 } }, trunk).verdict === 'rejected', 'gate: the API\'s held reads as held off');
  check(gateRecord(cycles, trunk, t0, { at: null }).nextMin === null && gateRecord(cycles, trunk, t0, null, { live: { version: 2 }, heldSinceLive: 7, scoredSinceLive: 9999 }).challengers === 9999, 'gate: rollup and next come from the API when given');
  check(g1.verdict === 'shipped' && g1.shippedV === 2 && g1.tx === 'T'.repeat(88), 'gate: a shipping search links its proposal');
}

// the right-now strip: what a small buy and sell pay this moment, against a normal 0.25% pool
{
  const { verdict, FLAT_PPM } = await import('../web-src/feenow.mjs');
  check(FLAT_PPM === 2500, 'right now: compared with a 0.25% pool');
  const v = (p, s) => verdict(p, s, 900);
  check(v(900, 'buy').word === 'about the lowest it charges' && v(900, 'buy').vs === "a 0.25% pool's fee is ~2.8x this" && v(900, 'buy').tone === 'calm', 'right now: the floor reads about the lowest it charges, with the multiple');
  check(v(2500, 'sell').tone === 'even' && v(4200, 'sell').tone === 'warm' && v(4200, 'sell').vs === "~1.7x a 0.25% pool's fee", 'right now: dearer than a normal dex says so, with the multiple');
  check(v(42000, 'sell').word === 'panic pricing' && v(42000, 'sell').tone === 'hot' && v(12000, 'buy').word === 'chase pricing', 'right now: 1% and up is panic (sell) or chase (buy) pricing');
  for (const page of ['index.html', 'trade.html']) {
    const html = readFileSync(join(WEB, page), 'utf8');
    // on /trade the strip holds its place from the first paint, so the page does not jump; it must hold it without a figure
    if (page === 'trade.html') {
      const strip = html.match(/<div class="nowfee nf-wide" data-nowfee[^>]*>.*/)?.[0] ?? '', words = strip.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
      check(/^reading the fee…\s+buying\s+·\s+selling\s+·$/.test(words), `${page}: before the pool is read the right-now strip holds its place with no number in it`);
    } else check(/data-nowfee[^>]*hidden/.test(html) && !/data-nowfee[^>]*>[^<]+</.test(html), `${page}: the right-now strip starts empty and hidden: live numbers only`);
    check(/>fee on this trade<\/dt><dd id="q-fee">/.test(html), `${page}: the swap says the fee on this trade before signing`);
  }
}

// /arena: beat the ai. the page, its way in from every header and footer, and the home cta
{
  const ar = readFileSync(join(WEB, 'arena.html'), 'utf8'), av = visible(ar);
  check(av.includes("the ai sets calm's fee.") && av.includes('think you can do better?'), 'arena: the lead');
  check(['ar-chart', 'ar-pre', 'ar-pts', 'ar-score', 'ar-res', 'ar-board', 'ar-name'].every((id) => ar.includes(`id="${id}"`)), 'arena: editor, presets, steppers, score, result and board');
  check(/<a href="\/arena" aria-current="page">beat the ai<\/a>/.test(ar) && ar.includes('/assets/page.js'), 'arena: marked in the nav, loads page.js');
  for (const page of ['index.html', 'how.html', 'trade.html', 'proof.html', '404.html']) {
    const html = readFileSync(join(WEB, page), 'utf8');
    const top = html.match(/<header class="top"[\s\S]*?<\/header>/)?.[0] || '', foot = html.match(/<footer[\s\S]*?<\/footer>/)?.[0] || '';
    check(top.includes('href="/arena">beat the ai</a>') && foot.includes('href="/arena">beat the ai</a>'), `${page}: beat the ai in the header and footer`);
  }
  const idx = readFileSync(join(WEB, 'index.html'), 'utf8');
  check(/<div class="ver-after reveal">\s*<a class="glass ar-cta" href="\/arena">/.test(idx), 'home: the beat-the-ai card opens the versions\' after-section');
  check((idx.match(/<a href="\/arena">beat the ai<\/a>/g) || []).length >= 3, 'home: beat the ai in the nav, the menu and the footer');
  const src = readFileSync(join(ROOT, 'web-src', 'arena.mjs'), 'utf8');
  check(src.includes("'/api/gt/challenge'") && src.includes("'/api/gt/challenge/board'") && src.includes('/api/gt/challenge?board=1&t='), 'arena: scores and reads the board from its own origin, fresh after a score');
  check(!src.includes('queued for') && src.includes('else if (r.wallet?.eligible)') && src.includes('selected curves'), 'arena: only eligible entries get selection guidance, no queue promise');
  check(ar.includes('id="ar-history"') && ar.includes('id="ar-saved"') && src.includes('round_changed') && !src.includes('sign(e.sign)'), 'arena: device history and manual review on rollover');
  check(!/timelock/i.test(src.replace(/\/\/.*$/gm, '')), 'arena: no retired words in its copy');
  const pg = readFileSync(join(ROOT, 'web-src', 'page.mjs'), 'utf8');
  check(pg.includes("import('./arena.mjs')"), 'arena: loaded only on /arena');
}

// /arena's bounty: a panel that starts hidden (live numbers only), a wallet that signs a message and
// nothing else, and the trunk naming a version a wallet wrote
{
  const ar = readFileSync(join(WEB, 'arena.html'), 'utf8');
  check(/<section class="glass ar-bounty" id="ar-bounty"[^>]*hidden>/.test(ar) && ar.includes('id="bo-v"') && ar.includes('id="bo-w"'), 'arena: the bounty panel starts hidden, with its balance and wallet slots');
  check(/<div class="ar-wal" id="ar-wal" hidden>/.test(ar) && ar.includes('id="ar-connect"') && /sign-message only/.test(ar), 'arena: connect wallet beside score it, hidden until the bounty answers, says it only signs a message');
  const aw = readFileSync(join(ROOT, 'web-src', 'arena-wallet.mjs'), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  check(aw.includes('calm: beat the ai bounty\\nround: ${round}\\nrule: ${hash}\\nwallet: ${address}\\nat: ${at}') && aw.includes("'solana:signMessage'") && !/signTransaction|signAndSendTransaction|sendTransaction/.test(aw), 'arena wallet: signs a message, never a transaction');
  const src = readFileSync(join(ROOT, 'web-src', 'arena.mjs'), 'utf8');
  check(src.includes('/api/gt/bounty') && /funded: typeof j\.wallet === 'string' && Number\.isFinite\(bal\) && bal > 0/.test(src) && src.includes("'funding pending'") && src.includes("'balance unknown'"), 'arena: no balance until funded and an unread balance is distinct from zero');
  check(src.includes('https://solscan.io/account/${b.wallet}') && src.includes("'/trade#swap'"), 'arena: the bounty wallet links to solscan; not enough $calm links to the buy flow');
  check(!/timelock/i.test(src.replace(/\/\/.*$/gm, '')), 'arena: still no retired words');
  const vs = readFileSync(join(ROOT, 'web-src', 'versions.mjs'), 'utf8');
  check(vs.includes('export const authorOf') && vs.includes('`written by ${shortAddr(by)}`'), 'versions: a version a wallet wrote is labelled "written by" on the trunk');
}

{
  const html = readFileSync(join(WEB, 'lock-calculator.html'), 'utf8');
  const src = readFileSync(join(ROOT, 'web-src', 'lock-calculator.mjs'), 'utf8');
  check(readFileSync(join(WEB, 'index.html'), 'utf8').includes('href="/lock-calculator"') && html.includes('simulation only.'), 'earn: staking preview is linked and labelled');
  check(['amount', 'others', 'funding', 'options', 'reward', 'share'].every((key) => html.includes('id="lc-' + key + '"')) && src.includes('previewLocks(input)') && !/fetch\(|wallet|Transaction/.test(src), 'staking preview: local calculation without a wallet');
}

console.log(fails ? `${fails} failed` : 'calm site: all checks passed');
process.exit(fails ? 1 : 0);
