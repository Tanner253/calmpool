// How the fee replay's reader (coin-tape.mjs) knows the site's own preview pictures (replay-card.mjs), and whom each one
// is for. The two are separate functions, so without this every shared link's read would arrive from one address and all
// of them would share one visitor's budget. The picture's function passes on the visitor or crawler it is answering,
// signed; the reader then counts that one, under the previews' own share.
//
// The signature is an HMAC over the coin and the visitor. Its key is CALM_CARD_KEY when that is set, else the address of
// the reader's upstream, which holds a key and which both functions of a deployment are given; neither can be worked out
// from a signature, and it only ever goes to this site. A read without a right one is an ordinary visitor's.
import { createHmac, timingSafeEqual } from 'node:crypto';

const HEADER = 'x-calm-card';
const key = () => ['CALM_CARD_KEY', 'CALM_REPLAY_RPC_URL', 'CALM_INDEX_RPC_URL', 'CALM_RPC_URL'].map((k) => (process.env[k] || '').trim()).find(Boolean);
const sign = (mint, who, k) => createHmac('sha256', k).update(`calm replay card\n${mint}\n${who}`).digest();

/** Who is asking: Vercel sets the header to the caller's own address. One visitor holds a whole IPv6 /64. */
export const visitor = (req) => { const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown'; return ip.includes(':') && !ip.includes('.') ? ip.split('::')[0].split(':').slice(0, 4).join(':') : ip; };
/** The header that says a read of this coin is a picture's, for who. None without a key. */
export function cardHeader(mint, who) {
  const k = key(), w = /^[\w.:-]{1,64}$/.test(who) ? who : 'unknown';
  return k ? { [HEADER]: `${sign(mint, w, k).toString('hex')} ${w}` } : {};
}
/** Whom a picture's read is for, or null when it is not one. */
export function cardVisitor(req, mint) {
  const k = key(), m = /^([0-9a-f]{64}) ([\w.:-]{1,64})$/.exec(String(req.headers[HEADER] || ''));
  return k && m && timingSafeEqual(Buffer.from(m[1], 'hex'), sign(mint, m[2], k)) ? m[2] : null;
}
