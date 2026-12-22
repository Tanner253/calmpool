// one link list for every header, phone menu and footer. tools/calm-web-build.mjs writes it into each page
// between the markers below, so the links are in the html itself; tests/nav.mjs checks no page drifted.
//   <!-- nav --> the header's links   <!-- menu --> the phone sheet   <!-- foot-nav --> the footer's links
// `test: true` marks a page that runs on solana's test network; the word shown comes from the staking
// record (testNet below), so it goes away the day the record has a mainnet entry.
// `flat: true` marks a group that is only a header sheet: the menu and the footer have room to list its pages
// beside the others.
export const LINKS = [
  { id: 'home', href: '/', t: 'home' },
  { id: 'how', href: '/how', t: 'how it works', short: 'how' },
  { id: 'trade', href: '/trade', t: 'trade' },
  { id: 'earn', href: '/#liquidity', t: 'earn' },
  { id: 'stake', href: '/stake', t: 'staking', test: true, sub: [
    { id: 'holders', href: '/holders', t: 'holder desk', d: 'check a balance, plan a split' },
    { id: 'unlocks', href: '/unlocks', t: 'unlocks', d: 'track test locks', test: true },
    { id: 'lock-calculator', href: '/lock-calculator', t: 'lock calculator', d: 'a simulation, no wallet' },
  ] },
  { id: 'arena', href: '/arena', t: 'beat the ai' },
  { id: 'tools', href: '/replay', t: 'tools', flat: true, sub: [
    { id: 'replay', href: '/replay', t: 'fee replay', d: 'any pump.fun coin, on calm\u2019s fee' },
    { id: 'sandwich', href: '/sandwich', t: 'sandwich check', d: 'what a bot could take from a buy' },
    { id: 'bag', href: '/bag', t: 'bag check', d: 'what the pool would really pay you' },
    { id: 'quantum', href: '/quantum', t: 'quantum check', d: 'any swap, with ml-dsa-44' },
  ] },
  { id: 'proof', href: '/proof', t: 'proof' },
];
// the menu's four plain answers to "where do you want to go?"
export const CHOICES = [
  { href: '/how', t: 'see how it works', d: 'what the fee does, in plain words.', ic: 'M3 13c1.5-3.4 3-3.4 4.5 0s3 3.4 4.5 0 3-3.4 4.5 0 3 3.4 4.5 0' },
  { href: '/trade#swap', t: 'trade', d: 'swap sol and $calm in the calm pool.', real: true, ic: 'M5 9h14l-3.5-3.5M19 15H5l3.5 3.5' },
  { href: '/#liquidity', t: 'earn fees from the pool', d: 'add sol and $calm. share the fees, and the price risk.', real: true, ic: 'M12 3.8c3.7 4.3 5.6 7.2 5.6 9.9a5.6 5.6 0 0 1-11.2 0C6.4 11 8.3 8.1 12 3.8z' },
  { href: '/arena', t: 'beat the ai', d: 'draw a fee curve and get a score. no wallet needed.', free: true, ic: 'M4 4.5V19.5H20.5M7 15.5c5.5 0 5.5-9 12.5-9.5' },
];
// the home page's own sections, in its menu only
const HOME = [['#try', 'try to panic'], ['#why', 'why'], ['#market', 'chart'], ['#check', 'check any coin'], ['#versions', 'versions']];

export const testNet = (stakeRecord) => (stakeRecord?.mainnet ? '' : 'devnet');
const listed = LINKS.flatMap((l) => (l.flat ? l.sub : [l]));
const PAGE = { index: 'home' };
export const pageId = (file) => { const n = file.replace(/\.html$/, ''); return PAGE[n] || n; };

const cur = (l, id) => (l.id === id ? ' aria-current="page"' : l.sub?.some((s) => s.id === id) ? ' aria-current="location"' : '');
const tag = (l, net) => (l.test && net ? `<i class="net-tag">${net}</i>` : '');
// data-stake-preview: the staking preview is the one place a mainnet page may say devnet (tests/calm-web.mjs)
const mark = (l, net) => (l.test && net ? ' data-stake-preview' : '');
const a = (l, id, net, t = l.t) => `<a href="${l.href}"${cur(l, id)}>${t}</a>${tag(l, net)}`;

export function headerNav(id, net) {
  const items = LINKS.map((l) => {
    if (!l.sub) return a(l, id, net, l.short || l.t);
    const sub = l.sub.map((s) => `<a href="${s.href}"${cur(s, id)}><b>${s.t}${tag(s, net)}</b><span>${s.d}</span></a>`).join('');
    return `<span class="nav-g" data-nav-group${mark(l, net)}>${a(l, id, net)}<button type="button" class="nav-more" aria-expanded="false" aria-controls="nav-sub-${l.id}" aria-label="more ${l.t} pages"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button><span class="nav-sub glass" id="nav-sub-${l.id}" hidden>${sub}</span></span>`;
  });
  return `<nav class="nav-main" id="nav-main" aria-label="pages">${items.join('')}</nav>`;
}
export function menuSheet(id, net, { view = false } = {}) {
  const go = CHOICES.map((c) => `<li><a class="mn-go" href="${c.href}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${c.ic}"/></svg><span class="mn-t">${c.t}</span>${c.real ? '<i class="mn-tag" data-net="mainnet" hidden>real sol</i>' : c.free ? '<i class="mn-tag free">free</i>' : ''}<span class="mn-d">${c.d}</span></a></li>`).join('');
  const all = listed.map((l) => (l.sub
    ? `<li class="mn-g"${mark(l, net)}>${a(l, id, net)}<ul>${l.sub.map((s) => `<li>${a(s, id, net)}</li>`).join('')}</ul></li>`
    : `<li>${a(l, id, net)}</li>`)).join('');
  const here = id === 'home' ? `<nav class="mn-here" aria-label="on this page"><p class="mn-k">on this page</p>${HOME.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</nav>` : '';
  const toggle = view ? '<div class="view-t menu-view" role="group" aria-label="how much detail"><button type="button" data-view="simple" aria-pressed="true">simple</button><button type="button" data-view="pro" aria-pressed="false">pro</button></div>' : '';
  return `<dialog class="menu" id="menu" aria-labelledby="menu-h"><div class="mn-in">
  <div class="mn-top"><p class="mn-h" id="menu-h">where do you want to go?</p>${toggle}<button type="button" class="x" id="menu-x" aria-label="close the menu">×</button></div>
  <ul class="mn-choices">${go}</ul>${here ? `\n  ${here}` : ''}
  <nav class="mn-all" aria-label="all pages"><p class="mn-k">all pages</p><ul>${all}</ul></nav>
</div></dialog>`;
}
export function footNav(id, net) {
  const [main, group] = [listed.filter((l) => !l.sub), listed.find((l) => l.sub)];
  const f = (l) => (tag(l, net) ? `<span class="fn-i">${a(l, id, net)}</span>` : a(l, id, net));
  return `<nav class="foot-nav" aria-label="all pages"><span class="fn-row">${main.map((l) => a(l, id, net)).join('')}<a href="/source/lean/">proof files</a></span><span class="fn-row"${mark(group, net)}>${f(group)}${group.sub.map(f).join('')}</span></nav>`;
}
export const MENU_BUTTON = '<button type="button" class="menu-b" id="menu-b" aria-expanded="false" aria-controls="menu" aria-haspopup="dialog" aria-label="menu"><i aria-hidden="true"></i>menu</button>';

// the three blocks written into a page's html; a page without a marker is an error, not a silent skip
export function applyNav(html, file, net) {
  const id = pageId(file), view = /<div class="view-t"/.test(html.replace(/<!-- menu -->[\s\S]*?<!-- \/menu -->/, ''));
  const eol = (html.match(/\r\n/g) || []).length * 2 > (html.match(/\n/g) || []).length ? '\r\n' : '\n'; // the page's own line endings
  const put = (s, name, body) => {
    const re = new RegExp(`<!-- ${name} -->[\\s\\S]*?<!-- /${name} -->`);
    if (!re.test(s)) throw new Error(`web/${file} has no <!-- ${name} --> block`);
    return s.replace(re, () => `<!-- ${name} -->${body.replaceAll('\n', eol)}<!-- /${name} -->`);
  };
  return put(put(put(html, 'nav', headerNav(id, net)), 'menu', menuSheet(id, net, { view })), 'foot-nav', footNav(id, net));
}
