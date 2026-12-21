// Decode the calm pool account (program/src/state.rs). No dependencies, so the website can read
// the pool with a bare JSON-RPC call.

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = '';
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; s = '1' + s; }
  return s;
}

export const POOL_SIZE = 1360;
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function decodePool(data) {
  const d = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const tag = String.fromCharCode(...d.slice(0, 8));
  if (tag !== 'CALMPL01') throw new Error('not a calm pool account');
  const u32 = (o) => dv.getUint32(o, true);
  const i32 = (o) => dv.getInt32(o, true);
  const u64 = (o) => dv.getBigUint64(o, true);
  const u128 = (o) => dv.getBigUint64(o, true) + (dv.getBigUint64(o + 8, true) << 64n);
  const key = (o) => base58(d.slice(o, o + 32));
  const histLen = u32(584);
  const history = [];
  for (let i = 0; i < Math.min(histLen, 16); i++) {
    const o = 592 + 48 * i;
    history.push({ generation: u32(o), slot: u64(o + 8), cert: hex(d.slice(o + 16, o + 48)) });
  }
  history.sort((a, b) => a.generation - b.generation);
  return {
    generation: u32(12),
    authority: key(16),
    mintA: key(48),
    mintB: key(80),
    vaultA: key(112),
    vaultB: key(144),
    lpMint: key(176),
    timelock: u64(208),
    pool: { ra: u64(216), rb: u64(224), supply: u64(232), sig: { vol: u32(240), drift: i32(244), anchor: u64(248) } },
    genome: d.slice(256, 336),
    genomeHex: hex(d.slice(256, 336)),
    cert: hex(d.slice(336, 368)),
    activeSince: u64(368),
    pending: d[376] === 1
      ? { genome: d.slice(384, 464), genomeHex: hex(d.slice(384, 464)), cert: hex(d.slice(464, 496)), eta: u64(496), proposed: u64(504) }
      : null,
    swaps: u64(512),
    volumeA: u128(520),
    volumeB: u128(536),
    feesA: u128(552),
    feesB: u128(568),
    historyLen: histLen,
    history,
  };
}
