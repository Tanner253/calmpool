// The loop's post-quantum signing key and where its signatures are published (site-src/pq.mjs says
// what is signed). The secret is two seeds, kept outside the repository like the upgrade key:
//   ~/.calm-cold/pq.<cluster>.json   (or CALM_PQ_KEY), never printed, never committed.
// The public keys are committed in pq/keys.<cluster>.json and baked into the verify page, so the
// browser checks the published keys against the pinned fingerprints before it trusts a signature.
// Signing never stops the loop: without a key, or on any failure, the record is published unsigned
// and the log says so.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { ROOT, siteData } from './paths.mjs';
import { cluster } from './net.mjs';
import { signStatement, verifySigned, fingerprint, fromHex, toHex, fileOf, PQ_CONTEXT, PQ_VERSION, SCHEMES } from '../../site-src/pq.mjs';

export const secretPath = (c = cluster()) => process.env.CALM_PQ_KEY || join(homedir(), '.calm-cold', `pq.${c}.json`);
export const publicPath = (c = cluster()) => join(ROOT, 'pq', `keys.${c}.json`);

/** Expand the seeds into key pairs. Seeds: ML-DSA-65 32 bytes, SLH-DSA-SHA2-128s 48 bytes. */
function expand(seeds) {
  const a = ml_dsa65.keygen(fromHex(seeds.mlDsa65Seed));
  const b = slh_dsa_sha2_128s.keygen(fromHex(seeds.slhDsaSeed));
  return { secret: { mlDsa65: a.secretKey, slhDsa: b.secretKey }, pub: { mlDsa65: toHex(a.publicKey), slhDsa: toHex(b.publicKey) } };
}

/** The public half, as published: keys.json beside the signatures, and pq/keys.<cluster>.json in the repo. */
export function publicDoc(pub, c = cluster(), created = new Date().toISOString()) {
  return {
    v: PQ_VERSION, cluster: c, context: PQ_CONTEXT, created,
    mlDsa65: { scheme: SCHEMES.mlDsa65.name, standard: SCHEMES.mlDsa65.standard, publicKey: pub.mlDsa65, fingerprint: fingerprint(pub.mlDsa65) },
    slhDsa: { scheme: SCHEMES.slhDsa.name, standard: SCHEMES.slhDsa.standard, publicKey: pub.slhDsa, fingerprint: fingerprint(pub.slhDsa) },
  };
}

let cached;
/** The signing key, or null when there is none (then nothing is signed). Checked against the committed public keys. */
export function loadKey(c = cluster()) {
  if (cached !== undefined) return cached;
  const p = secretPath(c);
  if (!existsSync(p)) return (cached = null);
  const k = expand(JSON.parse(readFileSync(p, 'utf8')));
  const pubFile = publicPath(c);
  if (existsSync(pubFile)) {
    const committed = JSON.parse(readFileSync(pubFile, 'utf8'));
    if (committed.mlDsa65.publicKey !== k.pub.mlDsa65 || committed.slhDsa.publicKey !== k.pub.slhDsa) throw new Error('the PQ key on disk does not match pq/keys.<cluster>.json');
    k.doc = committed;
  } else k.doc = publicDoc(k.pub, c);
  return (cached = k);
}

/** Make a new key (refuses to replace one). Writes the seeds to the cold path and the public keys to pq/. */
export function keygen(c = cluster(), random) {
  const p = secretPath(c);
  if (existsSync(p)) throw new Error(`a PQ key already exists for ${c}; not replacing it`);
  const seeds = { v: 1, cluster: c, mlDsa65Seed: toHex(random(32)), slhDsaSeed: toHex(random(48)) };
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, JSON.stringify(seeds), { mode: 0o600 });
  const k = expand(seeds);
  const doc = publicDoc(k.pub, c);
  mkdirSync(join(ROOT, 'pq'), { recursive: true });
  writeFileSync(publicPath(c), `${JSON.stringify(doc, null, 1)}\n`);
  cached = undefined;
  return doc;
}

const write = (f, v) => { writeFileSync(`${f}.tmp`, `${JSON.stringify(v, null, 1)}\n`); renameSync(`${f}.tmp`, f); };

/** Sign a statement and publish it in site/data/pq (or the cluster's own data dir), with the index and the keys. */
export function signAndPublish(statement, i, { dir: into = null } = {}) {
  const k = loadKey(statement.cluster);
  if (!k) return null;
  const signed = signStatement(k.secret, statement);
  const ok = verifySigned({ mlDsa65: { publicKey: k.pub.mlDsa65 }, slhDsa: { publicKey: k.pub.slhDsa } }, signed);
  if (!ok.mlDsa65 || !ok.slhDsa) throw new Error('a fresh PQ signature did not verify');
  const dir = into || join(siteData(), 'pq'); // another pool's statements go in its own folder
  mkdirSync(dir, { recursive: true });
  const file = fileOf(statement.kind, statement.gen, i);
  write(join(dir, file), signed);
  write(join(dir, 'keys.json'), k.doc);
  const idxPath = join(dir, 'index.json');
  const idx = existsSync(idxPath) ? JSON.parse(readFileSync(idxPath, 'utf8')) : { v: PQ_VERSION, records: [] };
  idx.records = idx.records.filter((r) => r.file !== file);
  idx.records.push({ kind: statement.kind, gen: statement.gen, ...(statement.kind === 'rejection' ? { i } : {}), file, sha256: signed.sha256, signedAt: statement.signedAt });
  idx.records.sort((a, b) => a.gen - b.gen || a.kind.localeCompare(b.kind) || (a.i ?? 0) - (b.i ?? 0));
  idx.updated = new Date().toISOString();
  write(idxPath, idx);
  return { file, sha256: signed.sha256 };
}
