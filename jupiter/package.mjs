// Assembles the Jupiter SDK as a standalone folder, ready to become its own private repo:
//
//   node jupiter/package.mjs [outDir]     default dist/calm-jupiter-sdk (gitignored)
//
// It holds only the AMM math (calm-core, byte for byte the crate the program runs) and the adapter
// with its tests and fixtures. Nothing else from this repo: no keys/, no .env, no site, loop, proofs
// or tools. No LICENSE file and no license field: that is the owner's choice. It refuses to finish if
// anything in the output looks like a secret or matches keys/private-denylist.txt (never printed).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = join(import.meta.dirname, '..');
const OUT = process.argv[2] ? join(process.cwd(), process.argv[2]) : join(ROOT, 'dist', 'calm-jupiter-sdk');
const J = join(ROOT, 'jupiter');

if (!existsSync(join(J, 'tests', 'vectors.json'))) execFileSync('node', [join(J, 'vectors.mjs')], { stdio: 'inherit' });

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const put = (p, s) => { mkdirSync(join(OUT, p, '..'), { recursive: true }); writeFileSync(join(OUT, p), s); };
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

// ---- workspace
put('Cargo.toml', `[workspace]
resolver = "2"
members = ["calm-core", "calm-jupiter"]

[workspace.package]
edition = "2021"
version = "1.0.0"
`);
put('.gitignore', 'target/\n');
put('rust-toolchain.toml', '[toolchain]\nchannel = "1.89.0"\n');

// ---- calm-core: the program's math, unchanged
const core = read('core/Cargo.toml').replace(/^license\.workspace = true\r?\n/m, '');
if (/license/.test(core)) throw new Error('core/Cargo.toml: unexpected license field');
put('calm-core/Cargo.toml', core);
for (const f of readdirSync(join(ROOT, 'core', 'src'))) cpSync(join(ROOT, 'core', 'src', f), join(OUT, 'calm-core', 'src', f));

// ---- the adapter
let jc = read('jupiter/Cargo.toml')
  .replace(/^license = .*\r?\n/m, '')
  .replace(/\r?\n# Its own workspace:[^\n]*\r?\n\[workspace\]\r?\nresolver = "3"\r?\n/, '')
  .replace('calm-core = { path = "../core" }', 'calm-core = { path = "../calm-core" }');
if (/license|\[workspace\]|\.\.\/core/.test(jc)) throw new Error('jupiter/Cargo.toml did not convert cleanly');
put('calm-jupiter/Cargo.toml', jc);
cpSync(join(J, 'src'), join(OUT, 'calm-jupiter', 'src'), { recursive: true });
for (const f of ['parity.rs', 'deltas.rs', 'mainnet.rs', 'vectors.rs', 'vectors.json', 'pool-snapshot.json']) cpSync(join(J, 'tests', f), join(OUT, 'calm-jupiter', 'tests', f));
cpSync(join(J, 'tests', 'fixtures'), join(OUT, 'calm-jupiter', 'tests', 'fixtures'), { recursive: true });
cpSync(join(J, 'Cargo.lock'), join(OUT, 'Cargo.lock'));

// ---- README
const POOL = JSON.parse(readFileSync(join(J, 'tests', 'pool-snapshot.json'), 'utf8')).pool;
const slot = (() => {
  const d = readFileSync(join(J, 'tests', 'fixtures', 'accounts', POOL, 'SysvarC1ock11111111111111111111111111111111.bin'));
  return { slot: d.readBigUInt64LE(16), time: new Date(Number(d.readBigInt64LE(48)) * 1000).toISOString().replace(/\.000Z$/, 'Z') };
})();
put('README.md', `# calm: Jupiter AMM adapter

Quotes and swap accounts for the calm pool on Solana, implementing Jupiter's \`Amm\` trait
(\`jupiter-amm-interface\` **0.7.0**, GitHub \`jup-ag/jupiter-amm-interface\` main, rev \`70f56e0\`: the
version \`jupiter-amm-test-kit\` targets).

| | |
|---|---|
| Program | \`CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw\` (immutable since 2026-12-20) |
| Pool | \`${POOL}\` |
| Mint A | \`5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump\` (calm, Token-2022 with metadata extensions only, 6 decimals) |
| Mint B | \`So11111111111111111111111111111111111111112\` (wSOL, SPL Token, 9 decimals) |
| Swap modes | ExactIn only (\`supports_exact_out() == false\`) |
| Accounts per swap | 7, plus the Token-2022 program when either mint uses it (8 for this pool) |

## Layout

- \`calm-core/\`: the pool math and fee interpreter, \`no_std\`, no dependencies. It is the same
  source the on-chain program compiles, and a Lean 4 model of it is kernel-checked separately.
  \`gov.rs\` is the genome timelock rule (propose, activate after the timelock, cancel).
- \`calm-jupiter/\`: the \`Amm\` impl (\`src/lib.rs\`) and its tests.

## How a quote works

- \`update()\` reads \`[pool, mint A, mint B]\`. The pool account carries the reserves, the fee signal
  and the active 80-byte fee genome; the mints only tell which token program each side uses.
- \`quote()\` runs \`calm_core::swap\`, the function the program runs, at the slot from Jupiter's
  \`ClockRef\`. The fee is dynamic (it depends on the genome and on a decaying volatility/drift
  signal), so the quote is exact for that slot. A genome change is proposed on-chain and can only
  activate after the pool's timelock (2,250 slots); until \`activate\` lands, a pending genome never
  prices a swap.
- A Token-2022 mint is accepted only with informational extensions (metadata and group pointers),
  the program's own rule, so a transfer always delivers the amount sent.
- \`get_swap_and_account_metas()\` returns the program's native swap accounts in on-chain order:
  user (signer), pool, vault A, vault B, user source, user destination, SPL Token, and Token-2022 when
  needed. The swap is \`Swap::Placeholder { data: Some([dir]) }\` (1 = A to B) until Jupiter assigns a
  variant; \`encode_swap()\` turns it into the instruction data \`[1, amount_in: u64, min_out: u64, dir: u8]\`.
- The swap needs no CPI caller check: it works as a top-level instruction or through any program.

## Tests

\`\`\`
cargo test                                              # everything, offline
cargo test --test parity                                # Jupiter's test kit
REFRESH=1 RPC=<mainnet-url> cargo test --test parity    # re-snapshot the mainnet pool (needs DNS)
\`\`\`

- **\`parity.rs\`**: \`jupiter_amm_test_kit::assert_pool_parity\` on the mainnet pool. For each swap it
  builds the adapter from the snapshot, quotes, executes the program's real swap instruction (the
  deployed binary) in LiteSVM, and asserts the user's output equals the quote exactly. Six swaps:
  0.001 / 0.01 / 0.1 SOL in, and 1,000 / 18,000 / 250,000 calm in (the Token-2022 side).
- **\`deltas.rs\`**: the same six swaps, sent with the quote as the minimum out (one unit more must
  fail). It asserts exact deltas on the user's source and destination, both vaults, and the pool
  account's reserves and fee signal against \`calm_core::swap\`, and that a swap never touches the genome.
- **\`mainnet.rs\`**: the pool's whole on-chain history replayed from \`init\`. Both real swaps quote
  exactly what the program logged (0.1 SOL in, 1,168,382.180931 calm out at fee 0.1100%; 0.5 SOL in,
  3,778,198.832167 calm out at fee 0.0904%), and the replayed state equals the snapshot's pool
  account. Then a difftest of the adapter against \`calm_core::swap\` over 200,000 random pool
  states, slots, amounts and directions, including corrupted genomes.
- **\`vectors.rs\`**: 624 cases, random pools plus the mainnet pool's account. Quotes, rejections,
  account lists and instruction data are compared with an independent JavaScript implementation
  (the one the calm site signs with): every quote, rejection, account list and instruction byte
  matches.

Fixtures (\`calm-jupiter/tests/fixtures/\`): the pool, both vaults, both mints and the sysvars read at
slot ${slot.slot} (${slot.time}), and \`calm.so\`, the deployed program. \`Cargo.lock\` starts from the test kit's own lockfile: LiteSVM 0.14 needs \`solana-clock\`
and the sysvar crates below 3.2.

## License

Not chosen yet.
`);

// ---- secret check: patterns that must never ship, plus the private denylist (values never printed)
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(OUT);
const bad = [/api[-_]?key/i, /helius/i, /BEGIN [A-Z ]*PRIVATE KEY/, /\bsecret\b/i, /keys\//, /\.env\b/, /mnemonic|seed phrase/i, /[0-9]{1,3}(,[0-9]{1,3}){63}/];
const deny = existsSync(join(ROOT, 'keys', 'private-denylist.txt'))
  ? readFileSync(join(ROOT, 'keys', 'private-denylist.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  : [];
let hits = 0;
for (const f of files) {
  if (/\.(so|bin)$/.test(f)) continue; // chain data, public on mainnet
  const s = readFileSync(f, 'utf8');
  for (const r of bad) if (r.test(s)) { hits++; console.error(`secret pattern ${r} in ${relative(OUT, f)}`); }
  deny.forEach((d, i) => { if (s.toLowerCase().includes(d.toLowerCase())) { hits++; console.error(`denylist entry #${i + 1} in ${relative(OUT, f)}`); } });
}
if (hits) { rmSync(OUT, { recursive: true, force: true }); console.error('refused: output removed'); process.exit(1); }
console.log(`${files.length} files in ${relative(ROOT, OUT) || OUT}; secret check clean (${deny.length} denylist entries)`);
