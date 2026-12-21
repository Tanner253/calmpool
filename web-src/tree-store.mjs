// Where the family tree lives between the loop (writer) and /api/gt/tree (reader).
//
// Vercel Blob when BLOB_READ_WRITE_TOKEN is set; otherwise plain files under CALM_TREE_DIR (default
// data/ in the working directory), so the loop and a local server work end to end before a Blob store
// exists. Keys, the same in both:
//   tree/<cluster>/index.json          cycles list, trunk (shipped versions), latest cycle number
//   tree/<cluster>/cycles/<n>.json     one search run's nodes (written once)
//   tree/<cluster>/certs/v<N>.json     version N's certificate, published when it is proposed
// Blob access is private by default (CALM_BLOB_ACCESS=public to change it): the site reads through the
// API function, never straight from the store.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';

export const SCHEMA = 1;
// CALM_TREE_NAME files a tree under another name than its network (a rehearsal next to devnet's own)
const treeName = (cluster) => { const n = process.env.CALM_TREE_NAME; return n && /^[a-z0-9-]{1,32}$/.test(n) ? n : cluster; };
export const indexKey = (cluster) => `tree/${treeName(cluster)}/index.json`;
export const cycleKey = (cluster, n) => `tree/${treeName(cluster)}/cycles/${Number(n)}.json`;
// version N's certificate (generation N-1's, byte for byte): { version, gen, sha256, lean }
export const certKey = (cluster, version) => `tree/${treeName(cluster)}/certs/v${Number(version)}.json`;

export function treeStore(env = process.env) {
  if (env.BLOB_READ_WRITE_TOKEN) return blobStore(env.BLOB_READ_WRITE_TOKEN, env.CALM_BLOB_ACCESS === 'public' ? 'public' : 'private');
  return fileStore(env.CALM_TREE_DIR || join(process.cwd(), 'data'));
}

function fileStore(dir) {
  const path = (key) => join(dir, ...key.split('/'));
  return {
    kind: 'file',
    async get(key) {
      try { return JSON.parse(await readFile(path(key), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async put(key, value) {
      const p = path(key), tmp = `${p}.tmp`;
      await mkdir(dirname(p), { recursive: true });
      await writeFile(tmp, JSON.stringify(value));
      await rename(tmp, p);
    },
  };
}

function blobStore(token, access) {
  const sdk = import('@vercel/blob');
  return {
    kind: 'blob',
    async get(key, { fresh = false } = {}) {
      const { get, BlobNotFoundError } = await sdk;
      try {
        const r = await get(key, { access, token, useCache: !fresh });
        if (!r || r.statusCode !== 200) return null;
        return JSON.parse(await new Response(r.stream).text());
      } catch (e) { if (e instanceof BlobNotFoundError) return null; throw e; }
    },
    async put(key, value) {
      const { put } = await sdk;
      await put(key, JSON.stringify(value), { access, token, allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 });
    },
  };
}
