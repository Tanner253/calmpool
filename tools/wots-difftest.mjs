// WOTS+ across implementations: the JS signer (loop/lib/wots.mjs) against the Lean model
// (proofs: Eidos.Wots, through eidosref's K command). For random keys and messages, valid and
// tampered signatures, the key Lean recovers must equal the one JS recovers, and for an untampered
// signature, the key JS derived. (Rust against Lean: the propose cases in difftest/.)
//   node tools/wots-difftest.mjs [cases] [--lean path]
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import * as W from '../loop/lib/wots.mjs';

const ROOT = join(import.meta.dirname, '..');
const n = Number(process.argv[2]) || 60;
const li = process.argv.indexOf('--lean');
const exe = li > 0 ? process.argv[li + 1] : join(ROOT, 'proofs', '.lake', 'build', 'bin', process.platform === 'win32' ? 'eidosref.exe' : 'eidosref');
const hex = (b) => (b.length ? Buffer.from(b).toString('hex') : '-');
const ref = spawn(exe, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: ref.stdout })[Symbol.asyncIterator]();
const ask = async (cmd) => { ref.stdin.write(`${cmd}\n!\n`); return (await lines.next()).value.trim(); };

let bad = 0, valid = 0;
const t0 = Date.now();
for (let c = 0; c < n; c++) {
  const master = randomBytes(32), k = c % 7;
  const msg = randomBytes(1 + (c * 37) % 300);
  let sig = W.sign(master, k, msg);
  const kind = c % 4; // 0, 1 valid; 2 one bit flipped; 3 another message
  let m = msg;
  if (kind === 2) { sig = Uint8Array.from(sig); sig[(c * 101) % sig.length] ^= 1 << (c % 8); }
  if (kind === 3) m = Uint8Array.from([...msg, 1]);
  const js = W.recoverKey(sig, m);
  const lean = await ask(`K ${hex(sig)} ${hex(m)}`);
  const want = kind < 2 ? hex(W.keyAt(master, k).key) : null;
  const ok = lean === hex(js) && (want === null || lean === want) && (kind < 2) === (lean === hex(W.keyAt(master, k).key));
  if (ok && kind < 2) valid++;
  if (!ok) { bad++; console.log(`MISMATCH case ${c} kind ${kind}: lean ${lean.slice(0, 16)} js ${hex(js).slice(0, 16)}`); }
}
ref.stdin.end();
console.log(`WOTS+ JS vs Lean: ${n} cases (${valid} valid signatures recovered their key), ${bad} mismatches, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(bad ? 1 : 0);
