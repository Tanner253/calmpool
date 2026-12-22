// calm's RPC relay (built to web/api/rpc.js, a Vercel function). Forwards the page's JSON-RPC calls to
// the endpoint in CALM_RPC_URL (a keyed URL, never returned or logged), else the public fallback.
// Same limits as before: own origins, read and send methods only, batch and body caps, per-IP budget,
// and a genesis check so the relay can never serve the wrong network.

/* global __CALM_DEFAULT_CLUSTER__, __CALM_FORCE_CLUSTER__ */
// Built twice: web/api/rpc.js on the site's cluster (CALM_CLUSTER), and web/api/rpc-devnet.js forced to devnet
// at build time (the staking preview), whose upstream is CALM_DEVNET_RPC_URL, else the public devnet endpoint.
const FORCED = typeof __CALM_FORCE_CLUSTER__ !== 'undefined' ? __CALM_FORCE_CLUSTER__ : null;
// The site's own address is one setting, CALM_SITE_ORIGIN (e.g. https://example.fun): the relay accepts it
// and its www twin. CALM_ORIGINS adds more, comma separated. CALM_CLUSTER (devnet | mainnet) picks the network.
const twin = (o) => { try { const u = new URL(o); u.hostname = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`; return u.origin; } catch { return null; } };
const SITE = (process.env.CALM_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
const ORIGINS = new Set([SITE, SITE && twin(SITE), ...(process.env.CALM_ORIGINS || '').split(',').map((s) => s.trim())].filter(Boolean));
const CLUSTER = FORCED || (process.env.CALM_CLUSTER === 'mainnet' ? 'mainnet' : process.env.CALM_CLUSTER === 'devnet' ? 'devnet' : __CALM_DEFAULT_CLUSTER__);
const GENESIS = { devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' }[CLUSTER];
const FALLBACK = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://api.mainnet-beta.solana.com' }[CLUSTER];
const OWN = /^https:\/\/calm(-[a-z0-9-]+)?\.vercel\.app$/; // the project's own vercel.app addresses
const METHODS = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getBalance', 'getTokenAccountBalance', 'getTokenAccountsByOwner', 'getTokenLargestAccounts',
  'getSlot', 'getRecentPerformanceSamples', 'getBlockHeight', 'getLatestBlockhash', 'getMinimumBalanceForRentExemption', 'getGenesisHash',
  'getSignatureStatuses', 'getSignaturesForAddress', 'getTransaction', 'getRecentPrioritizationFees',
  'simulateTransaction', 'sendTransaction',
]);
const MAX_BATCH = 100;
const MAX_BODY = 64 * 1024;
const PER_MIN = 600; // calls per IP per minute (a batch counts each call)
const hits = new Map();
let checked = null; // the upstream's genesis check, once per instance

const upstream = () => (FORCED === 'devnet' ? (process.env.CALM_DEVNET_RPC_URL || '') : (process.env.CALM_RPC_URL || '')).trim() || FALLBACK;

async function post(url, body) {
  // one line per upstream request, methods only (never the URL or the params): counts what reaches the RPC
  try { console.log(`calm-upstream relay${FORCED ? `-${FORCED}` : ''} ${[].concat(JSON.parse(body)).map((c) => c.method).join(',')}`); } catch { /* not logged */ }
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(25_000) });
  return { status: r.status, text: await r.text() };
}

// remembered only once the upstream gave a genesis hash; any other answer is asked again next time
async function genesisOk(url) {
  if (!checked) checked = post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }))
    .then(({ text }) => { const g = JSON.parse(text)?.result; if (typeof g !== 'string') { checked = null; return false; } return g === GENESIS; })
    .catch(() => { checked = null; return false; });
  return checked;
}

function budget(ip, calls) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > 60_000) hits.delete(k);
  const h = hits.get(ip);
  const cur = h && now - h.at < 60_000 ? h : { at: now, n: 0 };
  cur.n += calls;
  hits.set(ip, cur);
  return cur.n <= PER_MIN;
}

const rpcError = (id, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message } });

// Reads many visitors make alike (the pool account, the slot, slot timing) are answered from this instance's
// memory for a moment, and the same read in flight is shared, so the upstream sees one call however many
// pages ask. ms each answer is kept; a transaction is kept only once found. Sending, simulating, blockhashes
// and signature statuses always go to the upstream. When the upstream fails or rate-limits, a kept answer up
// to 5 minutes old stands in for it.
const KEEP = {
  getAccountInfo: 2_000, getMultipleAccounts: 2_000, getSlot: 1_000, getBlockHeight: 1_000, getBalance: 2_000,
  getTokenAccountBalance: 2_000, getTokenAccountsByOwner: 2_000, getSignaturesForAddress: 2_000,
  getRecentPrioritizationFees: 5_000, getTokenLargestAccounts: 30_000, getRecentPerformanceSamples: 60_000,
  getMinimumBalanceForRentExemption: 3_600_000, getGenesisHash: 3_600_000, getTransaction: 600_000,
};
const STALE_MS = 300_000;
const AGED = new Set(['getAccountInfo', 'getMultipleAccounts', 'getSlot']); // the state a price is read from
const kept = new Map(); // key -> { at, result }
const flying = new Map(); // key -> Promise<{ result } | { error }>
const keyOf = (c) => `${c.method}:${JSON.stringify(c.params ?? [])}`;
function keep(key, method, result) {
  if (method === 'getTransaction' && result == null) return; // not found yet: ask again next time
  if (kept.size > 2000) for (const [k, v] of kept) if (Date.now() - v.at > STALE_MS) kept.delete(k);
  if (kept.size > 4000) kept.clear();
  kept.set(key, { at: Date.now(), result });
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const fail = (code, message) => res.status(code).json(rpcError(null, message));
  if (req.method !== 'POST') return fail(405, 'POST only');
  const origin = req.headers.origin;
  if (!origin || !(ORIGINS.has(origin) || OWN.test(origin))) return fail(403, 'This RPC serves the calm site only.');
  if (!String(req.headers['content-type'] || '').includes('application/json')) return fail(415, 'JSON only');

  let body = req.body;
  try {
    if (typeof body === 'string' || Buffer.isBuffer(body)) {
      if (body.length > MAX_BODY) return fail(413, 'request too large');
      body = JSON.parse(String(body));
    } else if (JSON.stringify(body ?? null).length > MAX_BODY) return fail(413, 'request too large');
  } catch { return fail(400, 'bad JSON'); }

  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > MAX_BATCH) return fail(400, `1 to ${MAX_BATCH} calls per request`);
  for (const c of calls) {
    if (!c || typeof c !== 'object' || c.jsonrpc !== '2.0' || typeof c.method !== 'string') return fail(400, 'not a JSON-RPC 2.0 call');
    if (!METHODS.has(c.method)) return res.status(403).json(rpcError(c.id, `method not served here: ${String(c.method).slice(0, 40)}`));
  }
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!budget(ip, calls.length)) { res.setHeader('retry-after', '30'); return fail(429, 'Too many requests: wait a minute.'); }

  const url = upstream();
  try {
    if (!(await genesisOk(url))) return fail(502, 'The RPC upstream is not on the expected network.');
  } catch {
    return fail(502, 'The RPC upstream did not answer. Try again.');
  }
  // each call: from memory, joined to the same call in flight, or sent upstream (all such calls as one batch)
  const now = Date.now();
  let oldest = 0; // ms: the oldest kept answer used, sent as x-kept-sec so a page never takes it for a fresh read
  const answers = new Array(calls.length);
  const send = [];
  calls.forEach((c, i) => {
    const ttl = KEEP[c.method];
    if (!ttl) { send.push(i); return; }
    const key = keyOf(c), k = kept.get(key);
    if (k && now - k.at < ttl) { answers[i] = Promise.resolve({ result: k.result }); if (AGED.has(c.method)) oldest = Math.max(oldest, now - k.at); }
    else if (flying.has(key)) answers[i] = flying.get(key);
    else send.push(i);
  });
  let upstreamStatus = 200;
  if (send.length) {
    const batch = send.map((i, n) => ({ ...calls[i], id: n }));
    const p = post(url, JSON.stringify(batch)).then(({ status, text }) => {
      upstreamStatus = status;
      if (status === 429 || status >= 500) throw Object.assign(new Error('upstream'), { status });
      const list = [].concat(JSON.parse(text));
      return new Map(list.map((x) => [x.id, x]));
    });
    send.forEach((i, n) => {
      const c = calls[i], key = keyOf(c), cacheable = Boolean(KEEP[c.method]);
      const one = p.then((m) => {
        const x = m.get(n);
        if (!x) throw new Error('upstream');
        if (cacheable && !x.error) keep(key, c.method, x.result);
        return x.error ? { error: x.error } : { result: x.result };
      });
      if (cacheable) { flying.set(key, one); one.finally(() => flying.delete(key)).catch(() => {}); }
      answers[i] = one;
    });
  }
  const settled = await Promise.allSettled(answers);
  const out = [];
  for (let i = 0; i < calls.length; i++) {
    const s0 = settled[i], c = calls[i];
    if (s0.status === 'fulfilled') { out.push({ jsonrpc: '2.0', id: c.id ?? null, ...s0.value }); continue; }
    const k = KEEP[c.method] && kept.get(keyOf(c));
    if (k && Date.now() - k.at < STALE_MS) { oldest = Math.max(oldest, Date.now() - k.at); out.push({ jsonrpc: '2.0', id: c.id ?? null, result: k.result }); continue; } // a kept answer stands in
    // never the upstream's URL or error text
    if (upstreamStatus === 429) { res.setHeader('retry-after', '10'); return fail(429, 'The network is busy: try again in a few seconds.'); }
    return fail(502, 'The RPC upstream did not answer. Try again.');
  }
  res.setHeader('content-type', 'application/json');
  res.setHeader('x-kept-sec', String(Math.round(oldest / 1000)));
  return res.status(200).send(JSON.stringify(Array.isArray(body) ? out : out[0]));
}
