// calm's quantum check: how big a solana transaction would be with ML-DSA-44 signatures.
// The size model comes first. It decodes signed-length transaction envelopes locally. Signatures and account
// state are not verified. A zero-filled signature slot models an unsigned draft.
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const budgetKey = atob('AwZGb+UhFzL/7K26csOb57yM5bvF9xJrLEObOkAAAAA=');

function signatureId(first) {
  let number = 0n, zeros = 0, encoded = '';
  while (zeros < first.length && first.charCodeAt(zeros) === 0) zeros++;
  if (zeros === first.length) return '';
  for (let i = zeros; i < first.length; i++) {
    number = (number << 8n) | BigInt(first.charCodeAt(i));
  }
  while (number) {
    encoded = alphabet[Number(number % 58n)] + encoded;
    number /= 58n;
  }
  return '1'.repeat(zeros) + encoded;
}

function check(ok, message = 'Malformed Solana transaction.') {
  if (!ok) throw new Error(message);
}

export function parseWire(base64, expectedVersion) {
  check(typeof base64 === 'string' && base64.length <= 32768, 'Expected a base64 Solana transaction.');
  let data;
  try {
    data = atob(base64);
  } catch {
    throw new Error('Invalid base64 transaction.');
  }
  const wire = data.length;
  let pos = 0;
  function take(length) {
    const start = pos;
    pos += length;
    check(pos <= wire, 'Incomplete transaction.');
    return data.slice(start, pos);
  }
  function byte() {
    check(pos < wire, 'Incomplete transaction.');
    return data.charCodeAt(pos++);
  }
  function short() {
    let result = 0;
    for (let shift = 0; shift <= 14; shift += 7) {
      const v = byte();
      check((!shift || v !== 0) && (shift !== 14 || v < 4), 'Invalid compact length.');
      result |= (v & 127) << shift;
      if (v < 128) return result;
    }
    throw new Error('Invalid compact length.');
  }
  let format, signers, first, nkeys, count, lookup = 0, config = 0;
  const v1 = data.charCodeAt(0) === 129;
  if (v1) {
    format = 'v1';
    byte();
    signers = byte();
  } else {
    signers = short();
    first = take(64 * signers).slice(0, 64);
    const lead = byte();
    check(lead <= 128, 'Only legacy, v0 and v1 are supported.');
    format = lead === 128 ? 'v0' : 'legacy';
    check((format === 'v0' ? byte() : lead) === signers, 'Signature count mismatch.');
  }
  if (expectedVersion !== undefined && expectedVersion !== null) {
    const expected = expectedVersion === 'legacy' ? 'legacy' : 'v' + String(expectedVersion).replace(/^v/, '');
    check(format === expected, 'Transaction version mismatch.');
  }
  const readonlySigned = byte(), readonlyUnsigned = byte();
  check(signers > readonlySigned, 'Missing writable fee payer.');
  if (v1) {
    const mask = byte();
    check(mask < 32 && [0,3].includes(mask & 3) && take(3) === '\0\0\0', 'Invalid v1 configuration.');
    for (let m = mask; m; m >>= 1) config += 4 * (m & 1);
    take(32);
    count = byte();
    nkeys = byte();
  } else {
    nkeys = short();
  }
  check(nkeys >= signers + readonlyUnsigned && nkeys <= 255, 'Invalid account header.');
  const staticKeys = Array.from({length:nkeys}, () => take(32));
  check(new Set(staticKeys).size === nkeys, 'Duplicate static account.');
  const instructions = [];
  if (v1) {
    take(config);
    const headers = Array.from({length:count}, () => [byte(),byte(),byte() + 256 * byte()]);
    for (const [program,accounts,size] of headers) {
      instructions.push({program,indexes:take(accounts),payload:take(size)});
    }
    first = take(signers * 64).slice(0,64);
  } else {
    take(32);
    count = short();
    for (let i = 0; i < count; i++) {
      instructions.push({program:byte(),indexes:take(short()),payload:take(short())});
    }
    if (format === 'v0') {
      // Top-level programs must be static. Loaded keys need only their counts
      // to price inline expansion, so no table contents or RPC are required.
      const tables = short();
      for (let i = 0; i < tables; i++) {
        take(32);
        const loaded = take(short()).length + take(short()).length;
        check(loaded > 0, 'Empty address lookup.');
        lookup += loaded;
      }
    }
  }
  check(pos === wire, 'Unexpected trailing transaction data.');
  check(nkeys + lookup <= 255, 'Too many accounts for a v2 layout.');
  const budget = v1 ? -1 : staticKeys.indexOf(budgetKey);
  let fold = false, referenced = false, price = false, heap = false;
  let ix = 0, body = 0;
  for (const {program,indexes,payload} of instructions) {
    check(program > 0 && program < nkeys, 'Invalid program account.');
    check(indexes.length <= 255, 'Too many instruction accounts.');
    for (let j = 0; j < indexes.length; j++) {
      check(indexes.charCodeAt(j) < nkeys + lookup, 'Invalid account index.');
    }
    if (program === budget) {
      fold = true;
      price ||= payload.charCodeAt(0) === 3;
      heap ||= payload.charCodeAt(0) === 1;
      continue;
    }
    if (budget >= 0 && indexes.includes(String.fromCharCode(budget))) referenced = true;
    ix++;
    body += 4 + indexes.length + payload.length;
  }
  // Project explicit CU and loaded-data limits, plus price and heap when set.
  if (!v1) config = 8 + (price ? 8 : 0) + (heap ? 4 : 0);
  const keys = nkeys + lookup - Number(fold && budget >= signers && !referenced);
  const message = 42 + 32 * keys + config + body;
  if (v1) check(message + signers * 64 === wire);
  return {tx:signatureId(first),format,signers,wire,keys,lookup,ix,config,message};
}

export function measure(row, pqCount, cap) {
  const {signers, message} = row;
  check(Number.isSafeInteger(signers) && signers > 0 && Number.isSafeInteger(message) && message >= 0);
  check(Number.isInteger(pqCount) && pqCount >= 0 && pqCount <= signers, 'Invalid ML-DSA-44 signer count.');
  check(Number.isSafeInteger(cap) && cap >= 0, 'Invalid byte limit.');
  const signatures = 3734 * pqCount + 65 * (signers - pqCount);
  const bytes = message + signatures;
  return {bytes,signatures,room:cap - bytes};
}

// ── the page (web-src/quantum.mjs): where today's bytes go, the limits and their sources, what a
// visitor may paste, and the lookup ──

export const PQ_SIGNER = 3734; // type 1, bump 1, public key 1,312, signature 2,420 (simd-0759)
export const TYPED_SIGNER = 65; // type 1, ed25519 signature 64

const SIMD = 'https://github.com/solana-foundation/solana-improvement-documents/';
// status words are the proposals' own front matter, read 2026-12-21. 4,096: the feature account
// txv1aq4pp281K9um3tnPgkfX8UqtFT6wcVW3hNezGLL is active on mainnet (slot 447,120,000).
export const LIMITS = [
  { bytes: 4096, state: 'live on mainnet', note: 'v1 transactions', source: 'simd-0385', url: SIMD + 'blob/main/proposals/0385-transaction-v1.md' },
  { bytes: 8192, state: 'proposed', note: 'draft', source: 'simd-0742', url: SIMD + 'blob/main/proposals/0742-increase-txv1-size-limit.md' },
  { bytes: 12288, state: 'proposed', note: 'idea, open pull request', source: 'simd-0784', url: SIMD + 'pull/784' },
];
export const DEFAULT_LIMIT = 8192;
export const limitToday = format => format === 'v1' ? 4096 : 1232;

// calm's swaps on edgenet, a solana test cluster: edgenet/results/txs.json. one ml-dsa-44 signer each.
export const MEASURED = { limit: 8192, buy: 4284, sell: 4217, signers: 1 };

// Where the bytes of the transaction as it is today go. Only for a wire parseWire has accepted.
export function todayParts(base64, row) {
  const data = atob(base64);
  if (row.format === 'v1') {
    const header = 42 + row.config, accounts = 32 * row.keys, signatures = 64 * row.signers;
    return { header, accounts, signatures, instructions: row.wire - header - accounts - signatures };
  }
  let pos = 0;
  const short = () => { let n = 0; for (let shift = 0; shift < 21; shift += 7) { const v = data.charCodeAt(pos++); n |= (v & 127) << shift; if (v < 128) break; } return n; };
  const skip = size => { const n = short(); pos += n * size; }; // the count moves pos too, so read it first
  skip(64);
  const signatures = pos;
  pos += row.format === 'v0' ? 4 : 3;
  const keysAt = pos;
  skip(32);
  let accounts = pos - keysAt;
  pos += 32; // the recent blockhash
  const start = pos;
  for (let n = short(); n; n--) { pos++; skip(1); skip(1); }
  const instructions = pos - start;
  accounts += row.wire - pos; // v0's lookup tables
  return { header: row.wire - signatures - accounts - instructions, accounts, instructions, signatures };
}

// The same four parts in the model: parseWire's message split up, plus measure's signatures.
export function modelParts(row, pq) {
  const header = 42 + row.config, accounts = 32 * row.keys;
  return { header, accounts, instructions: row.message - header - accounts, signatures: measure(row, pq, 0).signatures };
}

export const total = parts => parts.header + parts.accounts + parts.instructions + parts.signatures;
export const num = n => n.toLocaleString('en-US');
export const verdict = room => room < 0 ? num(-room) + ' ' + (room === -1 ? 'byte' : 'bytes') + ' over'
  : room === 0 ? 'fits exactly' : 'fits with ' + num(room) + ' ' + (room === 1 ? 'byte' : 'bytes') + ' to spare';

// one plain sentence on what is large, and what would bring it under the limit
export function advice(row, pq, limit) {
  const parts = modelParts(row, pq), over = total(parts) - limit, rest = row.message;
  if (over <= 0) return 'signatures take ' + num(parts.signatures) + ' bytes, ' + Math.round(100 * parts.signatures / total(parts)) + '% of the total. everything else is ' + num(rest) + '.';
  if (parts.signatures >= limit) return 'the signatures alone are ' + num(parts.signatures) + ' bytes. trimming the rest cannot fix that. it needs a larger limit or fewer signers in one transaction.';
  const start = 'everything except signatures is ' + num(rest) + ' bytes, and it needs to lose ' + num(over) + '. ';
  const accounts = Math.ceil(over / 32);
  if (accounts < row.keys - row.signers) return start + 'at 32 bytes each, that is ' + accounts + ' fewer ' + (accounts === 1 ? 'account' : 'accounts') + '. a simpler route, or moving setup steps to an earlier transaction, could do it.';
  return start + 'it would have to be split into separate transactions, which then succeed or fail on their own.';
}

// text for the copy button. the link is only there when the transaction has a public signature.
export function resultText({ name, row, pq, limit, link }) {
  const { bytes, room } = measure(row, pq, limit), l = LIMITS.find(x => x.bytes === limit);
  return ['calm quantum check: ' + name,
    num(row.wire) + ' bytes today, ' + num(bytes) + ' with ML-DSA-44 (' + pq + ' of ' + row.signers + (row.signers === 1 ? ' signer)' : ' signers)'),
    verdict(room) + ' at ' + num(limit) + ' bytes (' + l.state + ', ' + l.source + ')',
    'a size model, not a security check. ' + link].join('\n');
}

/* ── what a visitor may paste ── */
export class CheckError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function base58Bytes(text) {
  let n = 0n;
  for (const c of text) {
    const digit = alphabet.indexOf(c);
    if (digit < 0) return null;
    n = n * 58n + BigInt(digit);
  }
  const bytes = [];
  for (; n; n >>= 8n) bytes.unshift(Number(n & 255n));
  for (const c of text) { if (c !== '1') break; bytes.unshift(0); }
  return bytes;
}

// 64 bytes of base58 whose last byte an ed25519 signature can have (its s value is below 2^253). Most secret
// keys, which are also 64 bytes, fail that. The rest are caught by isSecretKey before anything is sent.
export function isSignature(id) {
  if (typeof id !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(id)) return false;
  const bytes = base58Bytes(id);
  return bytes.length === 64 && bytes[63] <= 16;
}

/** A wallet's secret key: a 32-byte seed followed by the public key that seed makes. Told apart here, in the
 *  browser: one in fifteen would otherwise pass for a signature and be sent to the relay. */
export async function isSecretKey(id) {
  const bytes = typeof id === 'string' && id.length <= 88 ? base58Bytes(id) : null;
  if (bytes?.length !== 64) return false;
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  return ed25519.getPublicKey(Uint8Array.from(bytes.slice(0, 32))).every((b, i) => b === bytes[32 + i]);
}

const HOSTS = new Set(['solscan.io', 'explorer.solana.com', 'solana.fm']);
const bad = message => { throw new CheckError('input', message); };

// a transaction signature, an explorer link or a base64 transaction → { tx } or { wire }
export function readInput(value) {
  const text = String(value ?? '').trim();
  if (!text) bad('paste a transaction signature, an explorer link or a base64 transaction.');
  if (/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]+\//i.test(text) && !/\s/.test(text)) {
    let url;
    try { url = new URL(/^https?:/i.test(text) ? text : 'https://' + text); } catch { bad('that link is not readable. paste the transaction signature instead.'); }
    // base64 may hold slashes but never a dot, so anything here is a link
    if (!HOSTS.has(url.hostname.replace(/^www\./, ''))) bad('that link is not from solscan, solana explorer or solana.fm. paste the transaction signature instead.');
    const cluster = url.searchParams.get('cluster');
    if (cluster && !/^mainnet/i.test(cluster)) bad('that link is for a test network. this page reads solana mainnet.');
    const id = url.pathname.match(/^\/tx\/([^/]+)\/?$/)?.[1];
    if (!id) bad('that link does not open a transaction. paste a link with /tx/ in it.');
    if (!isSignature(id)) bad('the transaction signature in that link is not valid.');
    return { tx: id };
  }
  if (isSignature(text)) return { tx: text };
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text) && base58Bytes(text).length === 32) bad('that is an address, not a transaction. paste a transaction signature.');
  if (text.length <= 100) bad('that is not a transaction signature. copy the full signature from an explorer. never paste a secret key.');
  const wire = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(wire) || wire.length % 4) bad('that is not a transaction signature or a base64 transaction.');
  if (wire.length > 32768) bad('that is too large to be a solana transaction.');
  return { wire };
}

// #tx=<signature>, with the limit and the number of upgraded signers when they are not the defaults
export function readHash(hash) {
  const m = /^#tx=([1-9A-HJ-NP-Za-km-z]{64,88})(?:&limit=(4096|8192|12288))?(?:&pq=(0|[1-9]\d{0,2}))?$/.exec(hash);
  if (!m || !isSignature(m[1])) return null;
  return { tx: m[1], limit: m[2] ? Number(m[2]) : DEFAULT_LIMIT, pq: m[3] === undefined ? null : Number(m[3]) };
}
export function shareHash({ tx, signers }, limit, pq) {
  if (!isSignature(tx)) return '';
  return '#tx=' + tx + (limit === DEFAULT_LIMIT ? '' : '&limit=' + limit) + (pq === signers ? '' : '&pq=' + pq);
}

/* ── reading one ── */
const REASONS = {
  'Only legacy, v0 and v1 are supported.': 'only legacy, v0 and v1 transactions can be measured.',
  'Transaction version mismatch.': 'the transaction and its version do not match.',
  'Signature count mismatch.': 'the signature count does not match the message. keep the empty signature slots of an unsigned draft.',
  'Incomplete transaction.': 'the transaction is cut short. paste all of it.',
  'Unexpected trailing transaction data.': 'there is extra data after the transaction.',
  'Too many accounts for a v2 layout.': 'it names more accounts than the model can hold.',
};

// a wire → everything the page draws. a looked-up transaction must be the one that was asked for.
export function inspect(wire, version, tx) {
  let row;
  try { row = parseWire(wire, version); } catch (e) {
    throw new CheckError('layout', REASONS[e.message] || 'this is not a complete solana transaction.');
  }
  if (tx && row.tx !== tx) throw new CheckError('failed', 'the network returned a different transaction. try again.');
  return { row, today: todayParts(wire, row) };
}

// through the site's own relay, which allows getTransaction. nothing but the signature is sent.
export async function lookup(tx, signal, get = fetch) {
  if (!isSignature(tx)) bad('that is not a transaction signature.');
  let secret;
  try { secret = await isSecretKey(tx); } catch { throw new CheckError('failed', 'the page did not load fully. reload it and try again.'); }
  if (secret) bad('that looks like a secret key, so it was not sent anywhere. never paste a secret key into a website.');
  let response, answer;
  try {
    response = await get('/api/rpc', {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [tx, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }] }),
    });
  } catch {
    throw new CheckError('failed', 'could not reach the network. check your connection and try again.');
  }
  if (response.status === 429) throw new CheckError('busy', 'too many lookups right now. wait a minute and try again.');
  try { answer = await response.json(); } catch { answer = null; }
  if (answer?.error?.code === -32015) throw new CheckError('unsupported', 'this transaction uses a format that cannot be measured yet.');
  if (answer?.error?.code === -32602) throw new CheckError('input', 'the network did not accept that signature. check that it is complete.');
  if (!response.ok || !answer || answer.error || !('result' in answer)) throw new CheckError('failed', 'the network did not answer. try again in a moment.');
  const r = answer.result;
  if (r === null) throw new CheckError('missing', 'no mainnet transaction found for that signature. a new one can take a few seconds to appear, and very old ones may not be kept by our node.');
  const wire = r.transaction?.[0];
  if (typeof wire !== 'string') throw new CheckError('failed', 'the network sent an answer this page cannot read. try again.');
  return { tx, wire, version: r.version, slot: r.slot, time: Number.isSafeInteger(r.blockTime) ? r.blockTime : null, failed: Boolean(r.meta?.err) };
}
