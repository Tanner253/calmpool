// The pictures in the link previews of a shared fee replay, a shared sandwich check and a shared bag check (built to
// web/api/gt/replay-card.js, a Vercel function):
//
//   GET /api/gt/replay-card?mint=<address>               a 1200 x 675 PNG of that coin's own replay: the page's "save
//                                                        image", by the same code (replayCoin, sayReplay, layout, drawCard)
//   GET /api/gt/replay-card?mint=<address>&of=sandwich   a 1200 x 630 PNG of the most a bot could take from 1 SOL of it at
//                                                        a 10% limit, with /sandwich's numbers and words (sandwich-card.mjs)
//   GET /api/gt/replay-card?mint=<address>&of=bag        a 1200 x 630 PNG of what its pool would pay for a bag that the
//                                                        screen shows at 1 SOL, with /bag's numbers and words (bag-card.mjs)
//
// all drawn on raster.mjs's canvas, from the same answer, which is kept for all three: reads, budgets and times are one. When there is no result to show (not a coin, still on the curve, too few
// trades, a busy or slow reader) the answer is a redirect to a picture with no numbers on it (tools/replay-og.mjs, tools/bag-og.mjs; the sandwich check's own social card).
// Never an error, and never a number that was not worked out from the coin's own trades: the page's own social card has
// $calm's, so the replay's is not used here. A coin with no result keeps that answer for a minute; a reader that is busy, down or
// slow says nothing about the coin, so that answer is not kept and cannot take a good card's place at the edge.
//
// The trades come from the site's own /api/gt/replay, so its edge cache and its budgets hold here too and there is no
// other way to spend the upstream. Its address is fixed by the deployment (home(), below): nothing in a request can
// change where this reads. A preview crawler waits a few seconds at most, so this gives up after WAIT_MS; the reader
// carries on, and the next crawl finds its answer ready. The read says, signed, whom the picture is for (card-key.mjs), so
// the reader's budgets count that visitor or crawler and not this function; and one caller has only so many here.
//
// Cached at the edge as long as the trades are. Any other spelling of the address (extra parameters, escapes) is sent to
// the one that is cached, without a read. A request that a browser marks as another site's gets the general picture.
// A name with a character the card's font lacks is left out: the coin's address, always on the card, stands for it.
//
// CALM_CARD_ORIGIN (optional) is where to read the trades instead, for a local server.
/* global __CALM_REPLAY__ */
import { isAddress, replayCoin, EXAMPLES } from './coin-replay.mjs';
import { sayReplay } from './coin-words.mjs';
import { layout, pace } from './shadow-river.mjs';
import { drawCard, cardDate, CARD } from './coin-card.mjs';
import { readPool } from './sandwich.mjs';
import { askOf } from './sandwich-words.mjs';
import { drawSandwichCard, SIZE } from './sandwich-card.mjs';
import { askOf as bagOf } from './bag-words.mjs';
import { drawBagCard, SIZE as BAG } from './bag-card.mjs';
import { Raster, drawable } from './raster.mjs';
import { visitor, cardHeader } from './card-key.mjs';

const HOUSE = new Set([__CALM_REPLAY__.mint, ...EXAMPLES.map(([, mint]) => mint)]);
const TTL = 300, HOUSE_TTL = 900; // seconds, as coin-tape.mjs keeps its good answers
const WAIT_MS = 4_500; // for the trades, a redirect and the reading of them included
const MOST = 6 << 20; // bytes of an answer read, far more than a full one has
const AT_ONCE = 6; // coins being read at one time, per instance
const KEEP = 12, KEEP_MS = 3_600_000; // drawn cards held per instance (about a quarter of a megabyte each), and for how long
const EACH = 20, OF_ONE = 4; // for one caller: cards not held here, a minute, and at one time

/* ── where the trades are read ── */
const origin = (s) => (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s) ? s.toLowerCase() : null);
/** This deployment's own address. A preview reads itself (its automation secret, when there is one, opens its door); production, the site. */
function home(env = process.env) {
  const t = (k) => (env[k] || '').trim().replace(/\/+$/, '');
  if (t('CALM_CARD_ORIGIN')) return origin(t('CALM_CARD_ORIGIN'));
  if (env.VERCEL_ENV && env.VERCEL_ENV !== 'production') return /^[a-z0-9-]+\.vercel\.app$/i.test(t('VERCEL_URL')) ? `https://${t('VERCEL_URL')}` : null;
  return origin(t('CALM_SITE_ORIGIN')) || 'https://calmpool.fun';
}
const bare = (host) => host.replace(/^www\./, '');
let moved = null; // [from, to]: the site answers on www. or without it, and says so once
async function tape(mint, who) {
  const at = home(), signal = AbortSignal.timeout(WAIT_MS), path = `/api/gt/replay?mint=${mint}`, pass = process.env.VERCEL_ENV !== 'production' && process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (!at) return null;
  const get = (base) => fetch(base + path, { redirect: 'manual', signal, headers: { accept: 'application/json', 'user-agent': 'calm-replay-card', ...cardHeader(mint, who), ...(pass ? { 'x-vercel-protection-bypass': pass } : {}) } });
  let r = await get(moved?.[0] === at ? moved[1] : at);
  if (r.status >= 301 && r.status <= 308) {
    const to = new URL(r.headers.get('location') || '', at), from = new URL(at);
    if (to.protocol !== from.protocol || bare(to.host) !== bare(from.host) || to.host === from.host || to.pathname + to.search !== path) return null;
    r = await get(to.origin);
    if (r.status < 300) moved = [at, to.origin];
  }
  if (!r.body || !/^application\/json\b/.test(r.headers.get('content-type') || '')) return null;
  const got = [];
  let n = 0;
  for await (const c of r.body) { if ((n += c.length) > MOST) return null; got.push(c); }
  const b = JSON.parse(Buffer.concat(got).toString('utf8'));
  return typeof b?.state === 'string' ? b : null;
}

/* ── the card ── */
/** What there is a card of. draw(): an answer whose names the font can write, as a canvas, or null. general: the picture for a coin without one. */
const KINDS = {
  replay: { general: '/assets/replay-link-og.png', draw(body) {
    const r = replayCoin(body), say = r && sayReplay(r, body);
    if (!say) return null;
    const c = new Raster(CARD.width, CARD.height);
    drawCard(c, { say, L: layout(r.done, r.rule, pace(r.done)), date: cardDate(r.sum.to), mint: body.mint });
    return c;
  } },
  sandwich: { general: '/assets/sandwich-og.png', draw(body) {
    const view = readPool(body), ask = view && askOf(view, body);
    if (!ask) return null;
    const c = new Raster(SIZE.width, SIZE.height);
    drawSandwichCard(c, { ...ask, date: cardDate(view.t), mint: body.mint });
    return c;
  } },
  bag: { general: '/assets/bag-og.png', draw(body) {
    const view = readPool(body), ask = view && bagOf(view, body);
    if (!ask) return null;
    const c = new Raster(BAG.width, BAG.height);
    drawBagCard(c, { ...ask, date: cardDate(view.t), mint: body.mint });
    return c;
  } },
};
/** The card of an /api/gt/replay answer as a PNG, or null when there is no result in it. */
export function cardOf(body, of = 'replay') {
  const known = (s) => (typeof s === 'string' && drawable(s) ? s : null);
  if (body?.state !== 'ok' || !isAddress(body.mint)) return null;
  return KINDS[of].draw({ ...body, name: known(body.name), symbol: known(body.symbol) })?.png() ?? null;
}

const cards = new Map(), reading = new Map(); // its address (addressOf) -> { png, at, until }, and the reads under way
const hold = (key, card) => { cards.delete(key); if (cards.size >= KEEP) cards.delete(cards.keys().next().value); cards.set(key, card); return card; };
const addressOf = (mint, of) => `/api/gt/replay-card?mint=${mint}${of === 'replay' ? '' : `&of=${of}`}`;
/** { png, sec } or { sec } when there is none: sec is how long that answer stands. */
async function make(mint, of, key, who) {
  const old = cards.get(key);
  let b = null;
  try {
    b = await tape(mint, who);
    if (b?.state === 'ok' && b.mint === mint) {
      const png = cardOf(b, of), ttl = HOUSE.has(mint) ? HOUSE_TTL : TTL;
      if (png) {
        const sec = b.stale ? 30 : Math.max(60, Math.min(ttl, ttl - (Math.floor(Date.now() / 1000) - b.at || 0)));
        return { png: hold(key, { png, at: Date.now(), until: Date.now() + sec * 1000 }).png, sec };
      }
    }
  } catch (e) { console.log(`calm-card-error ${/^\w{1,40}$/.test(e?.name) ? e.name : 'Error'}`); b = null; } // the name only: a message may quote an address
  // what was true an hour ago, with its day on it, says more than no numbers, unless the coin itself has changed
  return b && b.state !== 'busy' && b.state !== 'down' ? { sec: 60 } : dated(old);
}
/** A card drawn within the hour, or nothing, and that not kept. */
const dated = (old) => (old && Date.now() - old.at < KEEP_MS ? { png: old.png, sec: 30 } : { sec: 0 });
const asked = new Map(); // caller -> { at, n, now }: how many this minute, and how many are under way
function card(mint, of, who) {
  const now = Date.now(), key = addressOf(mint, of), old = cards.get(key);
  if (old && now < old.until) return { png: old.png, sec: Math.max(30, Math.round((old.until - now) / 1000)) };
  let p = reading.get(key);
  if (p) return p;
  if (asked.size > 2000) for (const [k, a] of asked) if (!a.now && now - a.at > 60_000) asked.delete(k);
  let a = asked.get(who);
  if (!a) asked.set(who, a = { at: now, n: 0, now: 0 });
  if (now - a.at > 60_000) Object.assign(a, { at: now, n: 0 });
  if (reading.size >= AT_ONCE || a.now >= OF_ONE || a.n >= EACH) return dated(old);
  a.n++; a.now++;
  p = make(mint, of, key, who).finally(() => { a.now--; reading.delete(key); });
  reading.set(key, p);
  return p;
}

export default async function handler(req, res) {
  const send = (code, sec, headers, body) => {
    res.statusCode = code;
    res.setHeader('cache-control', sec ? `public, max-age=${Math.min(sec, 60)}, s-maxage=${sec}${body ? `, stale-while-revalidate=${sec * 2}, stale-if-error=${sec * 2}` : ''}` : 'no-store');
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    return res.end(req.method === 'HEAD' ? undefined : body);
  };
  let of = 'replay', u;
  const general = (sec) => send(307, sec, { location: KINDS[of].general });
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 0, { allow: 'GET, HEAD' });
  try { u = new URL(req.url, 'http://x'); } catch { return general(0); }
  const mint = u.searchParams.get('mint');
  of = ['sandwich', 'bag'].find((k) => u.searchParams.get('of') === k) || of;
  if (!isAddress(mint)) return general(3600);
  if (u.pathname + u.search !== addressOf(mint, of)) return send(308, 86400, { location: addressOf(mint, of) });
  const site = req.headers['sec-fetch-site'];
  if (site && !['same-origin', 'same-site', 'none'].includes(site)) return general(0); // never kept: the next one to ask may be a crawler
  const { png, sec } = await card(mint, of, visitor(req));
  return png ? send(200, sec, { 'content-type': 'image/png', 'content-length': png.length }, png) : general(sec);
}
