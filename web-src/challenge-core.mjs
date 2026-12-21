// "Beat the AI": the parts of the challenge API that need no network or store, so the loop's own
// tests can hold them to the loop (tests/challenge.mjs).
//   parseRule(input)   a visitor's rule, strictly checked, clamped into the program's envelope
//   cleanName(s)       an optional display name, at most 20 characters, letters digits space . _ -
//   feePoints(g)       the sell fee with no drift at the calm end and at volatility signals 200/1000/5000
//   scorer(wasmBytes)  calm-sim (engine/sim-wasm: the library the loop scores with) in WebAssembly
import { encode, decode, toHex, fromHex, feeOf, volMonotone, MIN_FEE, MAX_FEE, SIG_CAP, HL_MIN, HL_MAX } from '../client/math.mjs';

export const NAME_MAX = 20;
export const BODY_MAX = 4096;
export const FEE_AT = [['calm', 0], ['vol 200', 200], ['vol 1000', 1000], ['vol 5000', 5000]];
const KEYS = ['rebate', 'feeMin', 'feeMax', 'halfLife', 'vol', 'drift'];
const BOUND = 1e12; // larger than any field can be; keeps a malformed number from reaching the math

export class RuleError extends Error {
  constructor(code, message, field = null) { super(message); this.code = code; this.field = field; }
}
const bad = (message, field = null) => { throw new RuleError('bad_rule', message, field); };
const plain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;

function int(v, field) {
  if (typeof v !== 'number' || !Number.isInteger(v)) bad(`${field} must be a whole number`, field);
  if (Math.abs(v) > BOUND) bad(`${field} is out of range`, field);
  return v;
}
function curve(c, name) {
  if (!Array.isArray(c) || c.length !== 4) bad(`${name} must be 4 points`, name);
  return c.map((p, i) => {
    const f = `${name}[${i}]`;
    if (!plain(p)) bad(`${f} must be { x, y }`, f);
    const ks = Object.keys(p);
    if (ks.length !== 2 || !ks.includes('x') || !ks.includes('y')) bad(`${f} must have exactly x and y`, f);
    return { x: int(p.x, `${f}.x`), y: int(p.y, `${f}.y`) };
  });
}
const clampI = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A visitor's rule: a 160-hex genome, or its fields. Returns { genome, hex, adjustments }; throws RuleError. */
export function parseRule(input) {
  if (typeof input === 'string') {
    const h = input.trim().toLowerCase();
    if (!/^[0-9a-f]{160}$/.test(h)) bad('a rule in hex is 160 hex characters (80 bytes)');
    const g = decode(fromHex(h));
    if (!g) bad('those 80 bytes are not a valid calm rule (header, ranges or point order)');
    if (!volMonotone(g)) bad('the volatility curve must not go down');
    return { genome: g, hex: h, adjustments: [] };
  }
  if (!plain(input)) bad('rule must be a hex string or an object');
  const ks = Object.keys(input);
  for (const k of ks) if (!KEYS.includes(k)) bad(`unknown field ${k.slice(0, 32)}`, k.slice(0, 32));
  for (const k of KEYS) if (!(k in input)) bad(`missing ${k}`, k);
  const raw = { rebate: int(input.rebate, 'rebate'), feeMin: int(input.feeMin, 'feeMin'), feeMax: int(input.feeMax, 'feeMax'), halfLife: int(input.halfLife, 'halfLife'), vol: curve(input.vol, 'vol'), drift: curve(input.drift, 'drift') };
  const adj = [];
  const fix = (v, lo, hi, what) => { const c = clampI(v, lo, hi); if (c !== v) adj.push(`${what} clamped to ${c}`); return c; };
  const g = {
    rebate: fix(raw.rebate, 0, 100, 'rebate'),
    feeMin: fix(raw.feeMin, MIN_FEE, MAX_FEE, 'feeMin'),
    feeMax: fix(raw.feeMax, MIN_FEE, MAX_FEE, 'feeMax'),
    halfLife: fix(raw.halfLife, HL_MIN, HL_MAX, 'halfLife'),
  };
  if (g.feeMax < g.feeMin) { [g.feeMin, g.feeMax] = [g.feeMax, g.feeMin]; adj.push('feeMin and feeMax swapped'); }
  for (const name of ['vol', 'drift']) {
    let pts = raw[name].map((p, i) => ({ x: fix(p.x, 0, SIG_CAP, `${name}[${i}].x`), y: fix(p.y, 0, MAX_FEE, `${name}[${i}].y`) }));
    const sorted = [...pts].sort((a, b) => a.x - b.x);
    if (sorted.some((p, i) => p !== pts[i])) adj.push(`${name} points sorted by x`);
    pts = sorted;
    for (let i = 1; i < 4; i++) if (pts[i].x <= pts[i - 1].x) bad(`${name} needs 4 different x values`, name);
    if (name === 'vol') for (let i = 1; i < 4; i++) if (pts[i].y < pts[i - 1].y) { pts[i] = { ...pts[i], y: pts[i - 1].y }; adj.push(`vol[${i}].y raised to ${pts[i].y} (the volatility curve must not go down)`); }
    g[name] = pts;
  }
  const b = encode(g), d = decode(b);
  if (!d || !volMonotone(d)) bad('the rule left the program\'s envelope');
  return { genome: d, hex: toHex(b), adjustments: adj };
}

/** An optional display name: NFKC, letters digits space . _ - only, spaces collapsed, at most 20; '' is none. */
export function cleanName(s) {
  if (s == null || s === '') return null;
  if (typeof s !== 'string' || s.length > 64) throw new RuleError('bad_name', `name: a string of at most ${NAME_MAX} characters`, 'name');
  const n = s.normalize('NFKC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();
  if (n.length > NAME_MAX) throw new RuleError('bad_name', `name: at most ${NAME_MAX} characters`, 'name');
  return n || null;
}

/** The sell fee (no drift) at the calm end and at three volatility signals, in ppm. */
export const feePoints = (g) => FEE_AT.map(([at, vol]) => ({ at, vol, ppm: feeOf(g, vol, 0, 'a2b') }));

/** calm-sim in WebAssembly: score(split, slotsPerMin, hexes, marketText) gives the command-line tool's lines. */
export async function scorer(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const X = instance.exports;
  return {
    score(split, spm, hexes, market) {
      const req = new TextEncoder().encode(`score ${split} ${spm}\n${hexes.join('\n')}\n---\n${market}`);
      const p = X.alloc(req.length);
      new Uint8Array(X.memory.buffer, p, req.length).set(req);
      const code = X.run(p, req.length);
      const out = new TextDecoder().decode(new Uint8Array(X.memory.buffer, X.out_ptr(), X.out_len()));
      if (code !== 0) throw new Error(`calm-sim: ${out.trim()}`);
      return out.trim().split('\n').map((l) => JSON.parse(l));
    },
  };
}

/** A rule's train and held-out scores on a round's dataset, as the loop's gate computes them. */
export function scoreRule(sim, ds, hex) {
  const [tr] = sim.score(ds.trainSplit, ds.slotsPerMin, [hex], ds.train);
  const [te] = sim.score('test', ds.slotsPerMin, [hex], ds.test);
  if (tr.error || te.error) throw new RuleError('bad_rule', 'the simulator refused this rule');
  return { train: tr.score, heldOut: te.score, trainHours: (tr.pools?.[0]?.windows?.length ?? 0) * 6, heldOutHours: (te.pools?.[0]?.windows?.length ?? 0) * 6 };
}
