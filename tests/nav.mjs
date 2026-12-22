// One link list, every page: the header, the phone menu and the footer are written from web-src/nav-links.mjs
// by the site build, so this checks the pages that would be served. Also the phone menu's wiring, where "buy"
// links land, the words that changed when the program was locked, and the hero's example storm.
// Runs after tools/calm-web-build.mjs.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINKS, CHOICES, applyNav, testNet, menuSheet, headerNav, footNav } from '../web-src/nav-links.mjs';
import { STORM, stormOf, stormFee } from '../web-src/weather.mjs';
import { decode, fromHex } from '../client/math.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
let fails = 0;
const check = (cond, what) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const NET = testNet(JSON.parse(read('web/data/stake.json')));
const files = readdirSync(WEB).filter((f) => f.endsWith('.html'));
const pages = Object.fromEntries(files.map((f) => [f, read(`web/${f}`)]));
const block = (h, n) => h.match(new RegExp(`<!-- ${n} -->([\\s\\S]*?)<!-- /${n} -->`))?.[1] || '';
const hrefs = (s) => [...s.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

// every link goes to a page (and a section) that exists
const all = [...LINKS, ...LINKS.flatMap((l) => l.sub || [])];
for (const href of new Set([...all, ...CHOICES].map((l) => l.href))) {
  const [path, hash] = href.split('#');
  const file = path === '/' ? 'index.html' : `${path.slice(1)}.html`;
  check(Boolean(pages[file]) && (!hash || pages[file].includes(`id="${hash}"`)), `${href} leads somewhere`);
}

for (const [f, h] of Object.entries(pages)) {
  check(applyNav(h, f, NET) === h, `${f}: header, menu and footer match the link list`);
  const want = all.map((l) => l.href);
  check(['nav', 'menu', 'foot-nav'].every((n) => want.every((x) => hrefs(block(h, n)).includes(x))), `${f}: all ${want.length} pages in the header, the menu and the footer`);
  check((h.match(/id="menu-b"/g) || []).length === 1 && (h.match(/<dialog class="menu" id="menu"/g) || []).length === 1 && /aria-controls="menu"/.test(h), `${f}: one menu button, one menu`);
  check((h.match(/<body/g) || []).length === 1, `${f}: one body`);
  check(!/telegram|data-soc="tg"/.test(h), `${f}: no empty telegram slot`);
  check(!/until the program is locked|upgrade key (can|could) replace/.test(h), `${f}: doesn't say an upgrade key could replace the program`);
  if (f !== 'index.html') check(!/href="\/#swap"|href="\/trade"[^>]*>buy /.test(h) && hrefs(h).includes(f === 'trade.html' ? '#swap' : '/trade#swap'), `${f}: buy links go to the swap itself`);
}
check(/<a href="\/proof" aria-current="page">/.test(block(pages['proof.html'], 'nav')) && /href="\/stake" aria-current="location"/.test(block(pages['unlocks.html'], 'nav')), 'the current page is marked, and staking while on a page under it');

// the test-network word: on staking and unlocks only, and gone once staking has a mainnet record
for (const [n, s] of [['header', headerNav('home', 'devnet')], ['menu', menuSheet('home', 'devnet')], ['footer', footNav('home', 'devnet')]]) check((s.match(/net-tag/g) || []).length === 2, `${n}: devnet marked on staking and unlocks, nowhere else`);
check(testNet({ mainnet: { program: 'x' } }) === '' && !/devnet/.test(headerNav('home', '') + menuSheet('home', '') + footNav('home', '')), 'the devnet word goes away with a mainnet staking record');

// the menu opens: every page's script runs menus(), and nothing in the css hides the sheet's own links on a phone
for (const m of ['home', 'page', 'proof', 'trade-page']) check(/\bmenus\(\);/.test(read(`web-src/${m}.mjs`)), `${m}.mjs starts the menu`);
const css = read('web/assets/calm.css');
const phone = [...css.matchAll(/([^{}]*\bnav[^{}]*)\{[^{}]*display:\s*none/g)].map((m) => m[1].trim());
check(!phone.some((s) => s.split(',').some((x) => /^nav(\.| |$)/.test(x.trim()) || /^\.?menu nav/.test(x.trim()))), 'no css rule hides every nav, the menu included');
const chrome = read('web-src/chrome.mjs');
check(/showModal\(\)/.test(chrome) && /html\.menu-open \{ overflow: hidden/.test(css) && /documentElement\.classList\.add\('menu-open'\)/.test(chrome), 'the menu is modal and locks the page behind it');

{ // the links give way to the menu button at one width, in the css and in the script; a hash is never decoded (a stray % would throw)
  const w = Number(css.match(/@media \(max-width: (\d+)px\) \{ \.top \.nav-main \{ display: none/)?.[1]);
  check(w >= 1100 && css.includes(`@media (max-width: ${w}px) { .menu-b { display: inline-flex`) && chrome.includes(`(min-width: ${w + 1}px)`), `the menu button takes over from the links at ${w}px, everywhere at once`);
  check(!/decodeURI/.test(chrome), 'a link with a malformed % in its hash cannot stop a page');
}

// the lock, with its transaction
const dep = JSON.parse(read('web/data/deployment.mainnet.json'));
for (const f of ['index.html', 'how.html', 'proof.html']) check(pages[f].includes(`<a href="${dep.launch.links.upgrade}" target="_blank" rel="noopener">locked since ${dep.launch.date}</a>`), `${f}: says the program is locked and links the transaction on record`);

// /trade starts with its chunks on the way, as the home page does
for (const [f, js] of [['index.html', 'home.js'], ['trade.html', 'trade.js']]) {
  const pre = hrefs(block(pages[f], 'chunks'));
  const direct = [...read(`web/assets/${js}`).matchAll(/(?:from|import)\s*"\.\/chunks\/([^"]+)"/g)].map((m) => `/assets/chunks/${m[1]}`);
  check(direct.length > 0 && direct.every((d) => pre.includes(d)) && pre.every((p) => existsSync(join(WEB, p))), `${f}: every chunk ${js} imports is preloaded (${pre.length})`);
}

// the hero: the big number is the pool's fee; the storm is an example with its own number
const weather = read('web-src/weather.mjs');
check(!/fee-v/.test(weather), "the example storm can't write the big number");
check(stormOf(0) === 0 && stormOf(3) === 1 && stormOf(7) === 0 && stormOf(STORM) === 0, 'the example storm comes and goes once');
const rule = decode(fromHex(JSON.parse(read('web/data/replay.json')).rule.hex)); // the launch rule
const fee = stormFee(rule);
check(fee(0) < fee(0.5) && fee(0.5) < fee(1) && fee(1) <= 100_000, `the example runs the rule itself: ${fee(0) / 1e4}% to ${fee(1) / 1e4}%, inside the 10% cap`);
check(/example storm/.test(weather + pages['index.html']), 'and it is called an example');

console.log(fails ? `${fails} failed` : 'nav: all checks passed');
process.exit(fails ? 1 : 0);
