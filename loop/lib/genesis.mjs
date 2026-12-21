// Generation 0's record (site/data/gens/Gen0000.json): the pool's seed rule, scored alone, with its
// certificate. loop/run.mjs publishes it once when a network's loop first starts; loop/genesis.mjs
// rebuilds it on demand (for one that was left from another network).
//
// The seed rule comes from the chain: the pool's own genome while it is still at generation 0;
// after that, from the generation 0 certificate (proofs/Certs/.../Gen0000.lean), whose sha256 must be
// the hash the pool's history stores for generation 0. Anything else is refused, so the record can
// never show a rule or certificate the pool did not open with.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildCert, certPath } from './cert.mjs';
import { toSimInput, cached } from '../../engine/fetch.mjs';
import { sim, marketSummary } from '../../engine/evolve.mjs';
import * as G from '../../engine/genome.mjs';
import { decode, toHex } from '../../client/math.mjs';

const hexOf = (c) => (typeof c === 'string' ? c : Buffer.from(c).toString('hex'));

/** Score a genome alone (for generation 0, which was not evolved). */
export function scoreAlone(hex, market) {
  const pick = (split) => sim('score', market, split, [hex])[0];
  return { train: pick('train'), test: pick('test'), all: pick('all') };
}

/** The theorems of a certificate's text: name, doc comment and statement. */
export function theoremsOf(text) {
  const out = [];
  const re = /\/--((?:(?!-\/)[\s\S])*)-\/\s*\n\s*theorem\s+(\S+)\s*:\s*([\s\S]*?):=/g;
  let m;
  while ((m = re.exec(text))) out.push({ name: m[2], doc: m[1].replace(/\s+/g, ' ').trim(), statement: m[3].replace(/\s+/g, ' ').trim() });
  return out;
}

/** The seed rule's 80 bytes, from the chain (see the header). Throws when they cannot be proven. */
export function seedBytes(st) {
  if (st.generation === 0) return Buffer.from(st.genome);
  const first = st.history.find((h) => h.generation === 0);
  if (!first) throw new Error('the pool history no longer holds generation 0');
  const path = certPath(0);
  if (!existsSync(path)) throw new Error(`no generation 0 certificate at ${path}`);
  const file = readFileSync(path);
  const sha = createHash('sha256').update(file).digest('hex');
  if (sha !== hexOf(first.cert)) throw new Error(`${path} hashes to ${sha.slice(0, 8)}…, the pool stores ${hexOf(first.cert).slice(0, 8)}… for generation 0`);
  const m = /def rule : List Nat := \[([^\]]*)\]/.exec(file.toString('utf8'));
  if (!m) throw new Error(`${path} has no rule bytes`);
  const bytes = Buffer.from(m[1].split(',').map((x) => Number(x.trim())));
  if (bytes.length !== 80) throw new Error(`${path}: the rule is ${bytes.length} bytes, not 80`);
  return bytes;
}

/**
 * Generation 0's record for the pool. Builds (writes and checks) its certificate, which must hash to
 * what the pool stores. { cluster, dep, st, market } with st = loop/lib/chain.mjs readPool's answer.
 */
export function genesisRecord({ cluster, dep, st, market }) {
  const gbytes = seedBytes(st);
  const genome = decode(gbytes);
  const first = st.history.find((h) => h.generation === 0);
  const cert = buildCert(0, gbytes);
  const onChain = first ? hexOf(first.cert) : dep.gen0Cert;
  if (cert.hash !== onChain) throw new Error(`the rebuilt generation 0 certificate hashes to ${cert.hash.slice(0, 8)}…, the pool stores ${onChain.slice(0, 8)}…`);
  if (!cert.ok) throw new Error('the generation 0 certificate does not check');
  const hex = toHex(gbytes);
  return {
    gen: 0, parentGen: null, time: dep.createdAt, activatedAt: dep.createdAt, genome: hex, brief: G.brief(genome),
    description: G.describe(genome), origin: 'seed: the rule the pool opened with', changes: [],
    scores: { winner: scoreAlone(hex, market), parent: null, bestFlat: null },
    evolution: null, llm: { used: false }, market: marketSummary(toSimInput(cached())),
    trace: sim('trace', market, 'all', [hex]),
    cert: { name: cert.name, hash: cert.hash, onChain, ok: cert.ok, seconds: cert.seconds, log: cert.log, theorems: theoremsOf(cert.text), samples: cert.samples },
    difftest: null,
    chain: { cluster, programId: dep.programId, pool: dep.pool, proposeTx: null, activateTx: dep.initTx, activeSlot: first ? Number(first.slot) : null },
  };
}
