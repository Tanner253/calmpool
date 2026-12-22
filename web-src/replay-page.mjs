// A shared fee replay, a shared sandwich check and a shared bag check (built to web/api/gt/replay-page.js, a Vercel function; web/vercel.json
// sends all three kinds of address here):
//
//   GET /replay/<mint>
//   GET /sandwich/<mint>   ?buy= and ?limit= are the page's own business (sandwich-page.mjs): its preview is of 1 SOL at 10%
//   GET /bag/<mint>        its preview is of a bag the screen shows at 1 SOL. A bag of the visitor's own is after the #, so it never gets here
//
// The answer is web/replay.html, web/sandwich.html or web/bag.html, byte for byte as the build had it, but for the lines a link preview reads: the picture
// is that coin's own card (replay-card.mjs), and the title and the address name the coin. The picture's words hold
// whether or not there is a card for it: nothing is read to answer, no chain and no API, so a link costs nothing to open
// or to crawl. The page then reads the coin from its own address (coin-box.mjs).
//
// The one thing taken from the request is the coin's address. It must be base58 of 32 bytes, so it has no character
// that means anything in HTML. A link that has one address in it and something round it (a full stop, a pump.fun link)
// is sent to that coin's; any other to /replay?coin=, /sandwich?coin= or /bag?coin=, where the page says that the link has no coin in it.
/* global __CALM_REPLAY_HTML__, __CALM_SANDWICH_HTML__, __CALM_BAG_HTML__ */
import { isAddress } from './coin-replay.mjs';

/* what a preview of each says (\0: the coin's address, \x01: its short form) */
const SAYS = {
  replay: { card: '', title: 'fee replay: \x01 on calm\'s fee rule', alt: 'calm\'s fee replay: a coin\'s pumpswap trades put through calm\'s fee rule, drawn as a river' },
  sandwich: { card: '&amp;of=sandwich', title: 'sandwich check: \x01 on pumpswap', alt: 'calm\'s sandwich check: the most a bot could take from a buy on pumpswap, drawn as a sandwich', size: [['og:image:height', '630']] },
  bag: { card: '&amp;of=bag', title: 'bag check: \x01 on pumpswap', alt: 'calm\'s bag check: what the pool would pay for a bag of a coin, against what the screen says, drawn as a sack to scale' },
};
/** The page in pieces, so that joining them with a coin in place gives that coin's page. Throws unless every line it changes is there once. */
export function preparePage(html, of = 'replay') {
  const host = /<meta property="og:image" content="(https:\/\/[a-z0-9.-]+)\//.exec(html)?.[1];
  if (!host) throw new Error(`${of}.html has no og:image`);
  const say = SAYS[of], card = `${host}/api/gt/replay-card?mint=\0${say.card}`;
  for (const [name, text] of [['og:image', card], ['twitter:image', card], ['og:url', `${host}/${of}/\0`], ['og:title', say.title], ['twitter:title', say.title],
    ['og:image:alt', say.alt], ...say.size || []]) {
    const re = new RegExp(`(<meta (?:property|name)="${name}" content=")[^"]*(">)`, 'g');
    if (html.match(re)?.length !== 1) throw new Error(`${of}.html should have one ${name}`);
    html = html.replace(re, (_, a, b) => a + text + b);
  }
  const parts = html.split(/([\0\x01])/);
  return (mint) => parts.map((p) => (p === '\0' ? mint : p === '\x01' ? `${mint.slice(0, 4)}…${mint.slice(-4)}` : p)).join('');
}
const pages = { replay: preparePage(__CALM_REPLAY_HTML__), sandwich: preparePage(__CALM_SANDWICH_HTML__, 'sandwich'), bag: preparePage(__CALM_BAG_HTML__, 'bag') };

/** Which page, and what the link names: from the path as the visitor saw it, or the rewrite's ?mint= and ?of=. */
function named(url) {
  let u;
  try { u = new URL(url, 'http://x'); } catch { return { of: 'replay', all: [], q: new URLSearchParams() }; }
  const q = u.searchParams, m = /^\/(replay|sandwich|bag)\/([^/]+)\/?$/.exec(u.pathname);
  return m ? { of: m[1], all: [m[2]], q } : { of: ['sandwich', 'bag'].find((k) => q.get('of') === k || u.pathname.startsWith(`/${k}/`)) || 'replay', all: q.getAll('mint'), q };
}
/** The buy and the limit of a check, for the link its visitor is sent to: a plain number each, or left out. */
const kept = (of, q) => { const s = of === 'sandwich' ? ['buy', 'limit'].filter((k) => /^\d{1,9}(\.\d{1,9})?$/.test(q.get(k) || '')).map((k) => `${k}=${q.get(k)}`).join('&') : ''; return s && `?${s}`; };
const open = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
/** The one address in what a link names, whatever is round it (escaped, or escaped twice); null when there is none, or more than one. */
function within(all) {
  const found = new Set(all.flatMap((s) => open(open(s.slice(0, 2000))).match(/[1-9A-HJ-NP-Za-km-z]+/g) || []).filter(isAddress));
  return found.size === 1 ? [...found][0] : null;
}

export default function handler(req, res) {
  const send = (code, headers, body = '') => { res.statusCode = code; for (const [k, v] of Object.entries(headers)) res.setHeader(k, v); return res.end(req.method === 'HEAD' ? undefined : body); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { allow: 'GET, HEAD', 'cache-control': 'no-store' });
  const { of, all, q } = named(req.url), mint = all.length && all.every((x) => x === all[0]) && isAddress(all[0]) ? all[0] : null;
  if (!mint) return send(307, { location: within(all) ? `/${of}/${within(all)}${kept(of, q)}` : `/${of}?coin=`, 'cache-control': 'public, max-age=0, s-maxage=3600' });
  // the same for everyone until the next deploy, which clears the edge
  return send(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800' }, pages[of](mint));
}
