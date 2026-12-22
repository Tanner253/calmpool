// Serve the built calm site locally, the way Vercel will: clean URLs, the CSP from web/vercel.json,
// and web/api/*.js as functions. The relay forwards to CALM_RPC_URL if set (read from
// keys/rpc.devnet.txt when present; never printed), else the public endpoint.
//   node tools/calm-serve.mjs [port]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
const PORT = Number(process.argv[2] || 4173);
process.env.CALM_ORIGINS = [process.env.CALM_ORIGINS, `http://localhost:${PORT}`].filter(Boolean).join(',');
process.env.CALM_CARD_ORIGIN ??= `http://localhost:${PORT}`; // the link previews read this server's own tape
const keyFile = join(ROOT, 'keys', 'rpc.devnet.txt');
if (!process.env.CALM_RPC_URL && existsSync(keyFile)) process.env.CALM_RPC_URL = readFileSync(keyFile, 'utf8').trim();
if (!process.env.FAUCET_KEY && existsSync(join(ROOT, 'keys', 'faucet.json'))) process.env.FAUCET_KEY = readFileSync(join(ROOT, 'keys', 'faucet.json'), 'utf8').trim();
const vj = JSON.parse(readFileSync(join(WEB, 'vercel.json'), 'utf8'));
const CSP = vj.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.lean': 'text/plain; charset=utf-8', '.toml': 'text/plain; charset=utf-8', '.txt': 'text/plain' };
const fns = {};

// web/vercel.json rewrites (":name" and ":name(regex)"), applied as Vercel does: only when no file matches
const REWRITES = (vj.rewrites || []).map((r) => ({
  re: new RegExp(`^${r.source.replace(/\./g, '\\.').replace(/:(\w+)\(([^)]+)\)/g, '(?<$1>$2)').replace(/:(\w+)(?![^(]*\))/g, '(?<$1>[^/]+)')}$`),
  dest: r.destination,
}));

createServer(async (req, res) => {
  let url = new URL(req.url, `http://localhost:${PORT}`);
  if (!url.pathname.startsWith('/api/') && !existsSync(join(WEB, ...url.pathname.split('/')))) {
    for (const r of REWRITES) {
      const m = url.pathname.match(r.re);
      if (m) { url = new URL(r.dest.replace(/:(\w+)/g, (_, k) => encodeURIComponent(m.groups?.[k] ?? '')), url); req.url = url.pathname + url.search; break; }
    }
  }
  res.setHeader('Content-Security-Policy', CSP);
  if (url.pathname.startsWith('/api/')) {
    const name = url.pathname.slice(5).replace(/[^a-z/-]/g, '').replace(/\/{2,}|\.\./g, '');
    const file = join(WEB, 'api', `${name}.js`);
    if (!existsSync(file)) { res.statusCode = 404; return res.end(); }
    try { fns[name] ??= (await import(pathToFileURL(file).href)).default; } catch (e) { console.error(`api/${name} failed to load:`, String(e?.message || e).slice(0, 200)); res.statusCode = 500; return res.end(); }
    const chunks = [];
    // A new lookup, navigation or closing the page can cancel a POST while
    // its body is still arriving. Never let that end the local preview.
    try {
      for await (const c of req) chunks.push(c);
    } catch {
      if (!res.destroyed) { res.statusCode = 400; res.end(); }
      return;
    }
    req.body = Buffer.concat(chunks).toString('utf8');
    const shim = Object.assign(res, {
      status(c) { res.statusCode = c; return shim; },
      json(o) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); return shim; },
      send(t) { res.end(t); return shim; },
    });
    try { return await fns[name](req, shim); } catch (e) { console.error(`api/${name}:`, String(e?.message || e).replace(/https?:\/\/\S+/g, '<url>')); if (!res.headersSent) { res.statusCode = 500; res.end(); } return; }
  }
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^([\\/])+/, '');
  let f = join(WEB, p);
  if (!f.startsWith(WEB)) { res.statusCode = 403; return res.end(); }
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  else if (!existsSync(f) && existsSync(`${f}.html`)) f = `${f}.html`;
  if (!existsSync(f)) { res.statusCode = 404; f = join(WEB, '404.html'); }
  res.setHeader('content-type', TYPES[extname(f)] || (f.endsWith('lean-toolchain') ? 'text/plain; charset=utf-8' : 'application/octet-stream'));
  res.end(readFileSync(f));
}).listen(PORT, process.env.CALM_SERVE_HOST || '127.0.0.1', () => console.log(`calm site on http://localhost:${PORT}`));
