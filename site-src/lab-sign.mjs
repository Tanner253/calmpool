// The Fee Lab's share links (server side only): /api/fee-lab signs the headline it computed from the
// data it read, and /api/og-lab draws a preview only from a headline that carries a good signature, so
// a link can't make the site's image say something the simulator didn't. The key is baked into the two
// server bundles at build time (tools/site-build.mjs, keys/lab-sign.key) and never reaches a browser.
/* global __LAB_SIGN_KEY__ */
import { createHmac, timingSafeEqual } from 'node:crypto';

const KEY = () => (typeof __LAB_SIGN_KEY__ !== 'undefined' ? __LAB_SIGN_KEY__ : process.env.EIDOS_LAB_KEY || '');

/** The signature over the address, the pool name and the result fields; null without a key. */
export function sign(q, name, fields) {
  const k = KEY();
  if (!k) return null;
  return createHmac('sha256', k).update(`eidos-lab-v1|${q}|${name}|${fields}`).digest('base64url').slice(0, 16);
}

export function verify(q, name, fields, sig) {
  const want = sign(q, name, fields);
  if (!want || typeof sig !== 'string' || sig.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}
