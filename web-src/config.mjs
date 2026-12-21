// /api/config (built to web/api/config.js, a Vercel function): the site's runtime settings, read from the
// project's env at request time (edge-cached 30 s), so flipping a variable needs a redeploy, not a rebuild.
//   CALM_DEMO=true         the pages show seeded demo activity, labelled "demo data", and send nothing
//                          (never on mainnet: a mainnet site always shows the real pool)
//   CALM_CLUSTER           devnet | mainnet: which deployment record the pages read
//   CALM_SITE_ORIGIN       the site's own address, e.g. https://example.fun (links, cards, the relay's origin)
//   CALM_X_URL             the X account's link, once it exists
// Public values only: addresses, numbers, flags. Never a key or an RPC URL.

/* global __CALM_DEPLOYMENTS__, __CALM_DEFAULT_CLUSTER__ */
export function config(env = process.env) {
  const cluster = env.CALM_CLUSTER === 'mainnet' ? 'mainnet' : env.CALM_CLUSTER === 'devnet' ? 'devnet' : __CALM_DEFAULT_CLUSTER__;
  const site = (env.CALM_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  return {
    demo: env.CALM_DEMO === 'true' && cluster !== 'mainnet',
    cluster,
    deployment: __CALM_DEPLOYMENTS__[cluster] || null,
    siteOrigin: /^https?:\/\/[^/]+$/.test(site) ? site : null,
    x: /^https:\/\/(x|twitter)\.com\/\w+\/?$/.test(env.CALM_X_URL || '') ? env.CALM_X_URL : null,
  };
}

export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.setHeader('Allow', 'GET, HEAD'); return res.end(); }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // edge-cached a short while: every page view asks, and the answer changes only with the env, which takes a
  // redeploy on Vercel, and a deploy clears the edge cache
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=300');
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(config()));
}
