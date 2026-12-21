// calm's pre-launch mainnet read (built to web/api/rpc-mainnet.js, a Vercel function). The demo site stays
// on devnet; this one route reads mainnet so /proof can show the calm program there before the coin exists.
// GET only, and only these reads: the program account, its ProgramData account (the program's code and
// upgrade key) and recent slot timing. Upstream: CALM_MAINNET_RPC_URL (a keyed URL, never returned or
// logged), else the public mainnet endpoint; a genesis check keeps it on mainnet.
//
//   GET /api/rpc-mainnet?q=program | programdata | samples   (edge-cached 60 s; answers kept 60 s per
//   instance, a failed read 15 s)
const PROGRAM = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw';
const PROGRAM_DATA = 'AswPaqM9pvK5EdyM92rMZXnTAT3mE78vVcREpJykCekR'; // its ProgramData address under the upgradeable loader
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const FALLBACK = 'https://api.mainnet-beta.solana.com';
const GET = {
  program: { method: 'getAccountInfo', params: [PROGRAM, { encoding: 'base64', commitment: 'confirmed' }] },
  programdata: { method: 'getAccountInfo', params: [PROGRAM_DATA, { encoding: 'base64', commitment: 'confirmed' }] },
  samples: { method: 'getRecentPerformanceSamples', params: [30] },
};
const TTL = 60_000;
const FAIL_TTL = 15_000;
const PER_MIN = 60;
const cache = new Map(); // q -> { at, ttl, p: Promise<result> }
const hits = new Map();
let checked = null;

const upstream = () => (process.env.CALM_MAINNET_RPC_URL || '').trim() || FALLBACK;

async function post(body) {
  const r = await fetch(upstream(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
  if (!r.ok) throw new Error('upstream');
  return r.json();
}

// remembered only once the upstream gave a genesis hash; any other answer is asked again next time
function genesisOk() {
  if (!checked) {
    checked = post({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' })
      .then((j) => { if (typeof j?.result !== 'string') { checked = null; return false; } return j.result === GENESIS; })
      .catch(() => { checked = null; return false; });
  }
  return checked;
}

/** One read, shared by every request within its TTL (the promise is kept, so concurrent misses ask once). */
function read(q) {
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.p;
  const entry = { at: Date.now(), ttl: TTL, p: null };
  entry.p = (async () => {
    if (!(await genesisOk())) throw new Error('genesis');
    const j = await post({ jsonrpc: '2.0', id: 1, ...GET[q] });
    if (j?.error || !('result' in (j || {}))) throw new Error('upstream');
    return j.result;
  })();
  entry.p.catch(() => { entry.ttl = FAIL_TTL; });
  cache.set(q, entry);
  return entry.p;
}

function budget(ip) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > 60_000) hits.delete(k);
  const h = hits.get(ip);
  const cur = h && now - h.at < 60_000 ? h : { at: now, n: 0 };
  cur.n += 1;
  hits.set(ip, cur);
  return cur.n <= PER_MIN;
}

const err = (message, code = -32601) => ({ jsonrpc: '2.0', id: null, error: { code, message } });

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return res.status(405).json(err('GET only')); }
  const q = String(req.query?.q ?? new URL(req.url || '/', 'http://x').searchParams.get('q'));
  if (!Object.hasOwn(GET, q)) return res.status(400).json(err('q must be program, programdata or samples'));
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!budget(ip)) { res.setHeader('retry-after', '30'); return res.status(429).json(err('Too many requests: wait a minute.')); }
  try {
    const result = await read(q);
    res.setHeader('cache-control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=60');
    return res.status(200).json({ jsonrpc: '2.0', id: 1, result });
  } catch {
    return res.status(502).json(err('The mainnet RPC did not answer. Try again.', -32000)); // never the upstream's URL or error text
  }
}
