// Check every generation's Lean certificate against the hash the pool recorded on chain.
//   node tools/verify-certs.mjs              certificates and lineage fetched from the site, pool read from the site's network
//   node tools/verify-certs.mjs --lake       also re-check each certificate in Lean (writes it under proofs/Certs, runs lake)
//   --site <url>  --rpc <url>  --pool <address>   to point it elsewhere
// For each generation the pool's on-chain history holds (generation, slot, SHA-256 of the certificate). This
// fetches the certificate, hashes it, regenerates it from the genome published in the lineage (the text is
// deterministic in generation and genome), and, with --lake, has the Lean kernel check it again.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePool } from '../client/state.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const SITE = (arg('--site', process.env.CALM_SITE_ORIGIN) || '').replace(/\/$/, '');
if (!SITE) { console.error('give --site https://… or set CALM_SITE_ORIGIN'); process.exit(2); }
const LAKE_CHECK = process.argv.includes('--lake');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const get = async (path) => { const r = await fetch(`${SITE}${path}`); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r; };
const hexBytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

const dep = await (await get('/data/deployment.json')).json();
if (dep.cluster !== 'devnet' && dep.cluster !== 'mainnet') throw new Error(`the site shows an unknown network: ${dep.cluster}`);
process.env.EIDOS_CLUSTER = dep.cluster; // certificate names and text as published for that network
const { certText, certPath, certModule } = await import('../loop/lib/cert.mjs');
const RPC = arg('--rpc', dep.cluster === 'mainnet' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com');
const lineage = await (await get('/data/lineage.json')).json();
const pool = arg('--pool', dep.pool);
const rpc = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [pool, { encoding: 'base64', commitment: 'confirmed' }] }) }).then((r) => r.json());
const acct = rpc.result?.value;
if (!acct) throw new Error(`pool ${pool} not found on ${RPC}`);
if (acct.owner !== dep.programId) throw new Error(`pool is owned by ${acct.owner}, not the Eidos program ${dep.programId}`);
const state = decodePool(Buffer.from(acct.data[0], 'base64'));

let bad = 0;
const lake = process.platform === 'win32' ? join(process.env.USERPROFILE || '', '.elan', 'bin', 'lake.exe') : 'lake';
console.log(`pool ${pool} · program ${dep.programId} · ${state.history.length} generations on chain\n`);
for (const h of state.history) {
  const name = `Gen${String(h.generation).padStart(4, '0')}`;
  const rec = lineage.generations.find((g) => g.gen === h.generation);
  const notes = [];
  let ok = true;
  const text = await (await get(`/data/certs/${name}.lean`)).text();
  const fileHash = sha(Buffer.from(text, 'utf8'));
  if (fileHash !== h.cert) { ok = false; notes.push(`published file hashes to ${fileHash.slice(0, 12)}…, chain says ${h.cert.slice(0, 12)}…`); }
  if (!rec) { ok = false; notes.push('not in the published lineage'); }
  else if (certText(h.generation, hexBytes(rec.genome)) !== text) { ok = false; notes.push('does not match the certificate regenerated from the published genome'); }
  if (ok && LAKE_CHECK) {
    const p = certPath(h.generation);
    if (existsSync(p) && readFileSync(p, 'utf8') !== text) { ok = false; notes.push(`${p.slice(ROOT.length + 1)} differs from the published one`); }
    else {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text);
      const r = spawnSync(lake, ['build', certModule(h.generation)], { cwd: join(ROOT, 'proofs'), encoding: 'utf8', maxBuffer: 64 << 20 });
      if (r.status !== 0) { ok = false; notes.push(`lake build failed:\n${(r.stdout + r.stderr).slice(-800)}`); }
      else notes.push('Lean re-checked');
    }
  }
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}  slot ${h.slot}  ${h.cert.slice(0, 16)}…${notes.length ? '  ' + notes.join('; ') : ''}`);
}
const live = lineage.generations.at(-1);
if (live && state.genomeHex !== live.genome) { bad++; console.log(`FAIL the pool's live genome is not the lineage's last (gen ${live.gen})`); }
else console.log(`\nok   the pool's live genome is generation ${live?.gen}'s, as published`);
if (state.pending) console.log(`note a proposal is pending: cert ${state.pending.cert.slice(0, 16)}…, activates after slot ${state.pending.eta}`);
console.log(bad ? `\n${bad} problem(s)` : '\nall certificates match the chain');
process.exit(bad ? 1 : 0);
