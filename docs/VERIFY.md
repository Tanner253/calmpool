# Verify it yourself

These steps check calm's main claims from public data and this repository. You need no key and send no transaction.

Results marked "maintainer check" come from a fresh clone on the maintainer's own machine on 2026-12-21. They are not an
independent audit.

| Step | Claim | Needs |
|---|---|---|
| [1](#1-the-program-is-immutable) | The mainnet program cannot be changed | Node, or any explorer |
| [2](#2-the-source-matches-the-chain) | This source builds to the program on chain | Linux or WSL, Solana CLI |
| [3](#3-the-proofs-hold) | The Lean proofs check | Lean |
| [4](#4-check-a-certificate) | Each fee rule has a valid certificate | Node, Lean |
| [5](#5-the-code-matches-the-model) | The Rust and JavaScript match the Lean model | Rust, Lean, Node |
| [6](#6-the-timelock-and-pool-settings) | The timelock is 2,250 slots | Node |
| [7](#7-the-edgenet-results) | The Edgenet results are as described | A text editor |
| [8](#8-the-staking-program) | What calm-stake does | Linux or WSL, Solana CLI |

## Setup

```sh
git clone -c core.autocrlf=false https://github.com/Tanner253/calmpool.git
cd calmpool
npm ci --ignore-scripts
```

The `autocrlf` flag matters. With CRLF line endings the certificate hashes in step 4 will not match.

Run every command from the repository root unless it says otherwise. The public RPC endpoint is rate-limited; use your own if a
command fails with error 429.

## 1. The program is immutable

```sh
node tools/program-hash.mjs CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw https://api.mainnet-beta.solana.com
```

Pass the RPC address as shown. Without it the tool reads devnet, where the same program ID is upgradeable.

Expected:

```json
{
 "program": "CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw",
 "programData": "AswPaqM9pvK5EdyM92rMZXnTAT3mE78vVcREpJykCekR",
 "deployedSlot": 483934702,
 "upgradeAuthority": "none (immutable)",
 "executableHash": "eff64d2773c579a4b59d214d3af513c83555ca9da267b079e5efdf279dc8391f"
}
```

To check without our code, run `solana program show CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw --url mainnet-beta` and look for
`Authority: none`.

## 2. The source matches the chain

You need solana-cli 4.4.2 (cargo-build-sbf 4.5.0, platform-tools v1.57).

```sh
bash tools/build-program.sh
```

Compare the printed `executable hash` with step 1. The program is 84,400 bytes.

**Maintainer check: matched.** A clean clone built to `eff64d27...8391f`, the mainnet hash.

**What is missing:**

- There is no container-pinned build, such as `solana-verify build`. A different toolchain may give a different hash.
- We know of no registration with a public verified-build service.
- Nobody outside the project is known to have repeated this build. **If you do, please open an issue with your result, whether it
  matches or not.**

## 3. The proofs hold

```sh
cd proofs
lake build
lake env lean Calm/Axioms.lean
cd ..
```

The build must finish without errors. The second command lists the axioms behind each main theorem. Expect only `propext`,
`Classical.choice` and `Quot.sound`. If you see `sorryAx`, a proof is unfinished.

Then read the theorem **statements**, because a proof is only as useful as what it states. [PROOFS.md](PROOFS.md) says where they
are and what they leave out.

**Maintainer check: passed**, with all 24 listed theorems on those three axioms.

## 4. Check a certificate

**Read the chain.** This prints the active rule and the certificate hash of every version:

```sh
node --input-type=module -e '
import { decodePool } from "./client/state.mjs";
const body = { jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: ["Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM", { encoding: "base64" }] };
const r = await fetch("https://api.mainnet-beta.solana.com", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
const p = decodePool(Buffer.from(r.result.value.data[0], "base64"));
console.log("active rule", p.genomeHex);
for (const h of p.history) console.log("generation", h.generation, "slot", h.slot, "certificate", h.cert);
'
```

**Hash the files.** Each hash must equal the chain's for that generation:

```sh
sha256sum proofs/Certs/Mainnet/Gen*.lean
```

**Check the bytes.** The `Fee rule (hex)` line in the newest file must equal `active rule` above:

```sh
grep "Fee rule (hex)" proofs/Certs/Mainnet/Gen0003.lean
```

That line is a comment. The line that counts is `def rule`, which lists the same bytes in decimal. This compares it directly:

```sh
node -e '
const t = require("fs").readFileSync("proofs/Certs/Mainnet/Gen0003.lean", "utf8");
console.log(Buffer.from(t.match(/def rule : List Nat := \[([^\]]+)\]/)[1].split(",").map(Number)).toString("hex"));
'
```

**Check the proof** with Lean:

```sh
cd proofs
lake build Certs.Mainnet.Gen0003
cd ..
```

If all four agree, the live rule is covered by the safety theorem.

A rule newer than this clone will have no file here. The site serves each certificate at
`https://www.calmpool.fun/source/v<N>.lean`, for version N. Save it as `proofs/Certs/Mainnet/Gen<N-1>.lean`, with the number padded
to four digits, then repeat the steps. **Read a downloaded Lean file before building it**, because Lean can run code while it checks a
file.

`tools/verify-certs.mjs` was written to do all this in one command. It does not work against the live site today, because it needs
`/data/lineage.json`, which the site does not serve.

**Maintainer check: all four versions matched.**

## 5. The code matches the model

Build the proofs first (step 3). On Windows, add `.exe` to `calmref`.

```sh
cargo test --release -p calm-core
cargo run --release -q -p calm-difftest -- --scale 0.02 --lean proofs/.lake/build/bin/calmref
mkdir -p site/data && node loop/jscheck.mjs 20000
node tools/wots-difftest.mjs 40 --lean proofs/.lake/build/bin/calmref
```

Each must report no mismatches. Raise `--scale` to 1 for about 4.3 million cases, and change `--seed` to try other inputs.

**Maintainer check: passed** at these sizes. The full run was not repeated.

These tests compare arithmetic. The account checks in `program/src/lib.rs` need reading, and the local-validator tests in
`tests/program-adversarial.mjs` exercise them. Those were not rerun for this document.

## 6. The timelock and pool settings

```sh
node --input-type=module -e '
const body = { jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: ["Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM", { encoding: "base64" }] };
const r = await fetch("https://api.mainnet-beta.solana.com", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
const d = Buffer.from(r.result.value.data[0], "base64");
console.log("owner", r.result.value.owner);
console.log("timelock slots", d.readBigUInt64LE(208), "generation", d.readUInt32LE(12), "pending", d[376]);
'
```

Expect the calm program as owner and a timelock of 2,250. The offsets are in [ARCHITECTURE.md](ARCHITECTURE.md#pool-account). No
instruction in `program/src/lib.rs` changes the timelock or the authority after the pool is opened.

## 7. The Edgenet results

Edgenet was a short-lived test cluster, created 2026-12-17 with a 7-day life. You may not be able to query it any more, so what
remains is the record in `edgenet/results/`:

- `program-hash.txt`: the program there had the mainnet hash.
- `table.md`: every transaction, with its size, compute units and result.
- `zero-ed25519.txt`: the swaps carried one ML-DSA-44 signature and no Ed25519 signature.
- `negative.txt`: the refused actions and their errors.
- `NN-*.json`: raw `getTransaction` replies.

These are the project's own recordings. If the cluster is gone, they cannot be checked independently.

## 8. The staking program

calm-stake is on devnet only. To see what runs there:

```sh
node tools/program-hash.mjs stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr https://api.devnet.solana.com
```

It shows an upgrade authority, so the program can change at any time. To build and test the source here:

```sh
bash stake/build.sh
bash stake/build.sh test
```

**Maintainer check, 2026-12-21: 11 tests passed, 2 ignored** (they need the previous binary). The build was 167,624 bytes with
SHA-256 `5aaa55a867e9ac7e39e0e3cd6a70c363c9387b9e9215d30953a627b664c5f2a4`.

This source is ahead of devnet. To reproduce the devnet program, check out commit `dc2ee39` and build that: it gives 165,808 bytes
with SHA-256 `06dfd72860b41f8943a2d7f1b76a34ba1400ca59222dda88446b921d95268bcb`, which was byte-for-byte identical to the program on devnet. There are
two hashes for that program. `build.sh` hashes the whole file. `program-hash.mjs` drops trailing zero bytes first and prints
`5742035deffaf3b61370ed623de113f50246c46c3b6ff659beb66b35010ebd19`. See also [stake/DEVNET.md](../stake/DEVNET.md) and
[STAKING.md](STAKING.md).

## What these steps do not show

- That the off-chain gates ran for a given rule. The chain does not record that; see
  [AI-LOOP.md](AI-LOOP.md#what-the-chain-enforces).
- That the website serves the code in this repository. No reproducible check for the site build exists yet.
- That a fee rule is profitable.
