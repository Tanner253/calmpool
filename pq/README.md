# pq

Public keys only. `keys.mainnet.json` holds the ML-DSA-65 and SLH-DSA-SHA2-128s public keys, with SHA-256 fingerprints, that check the
signatures on the loop's published records.

The matching secrets are kept outside the repository.

- **Code:** `site-src/pq.mjs` (statements, signing, checking) and `loop/lib/pq-sign.mjs` (key loading, publishing).
- **Test:** `node tests/pq.mjs`

These signatures are not checked on chain. The one-time WOTS+ signature on each proposal is separate: its current public key hash is in
the pool's key account, not here. See [docs/POST-QUANTUM.md](../docs/POST-QUANTUM.md).
