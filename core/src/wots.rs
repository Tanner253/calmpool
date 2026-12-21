//! Quantum-safe genome governance: WOTS+ one-time signatures over SHA-256, the check `propose`
//! runs before a genome can be scheduled. Mirrors `Eidos.Wots` in `proofs/Eidos/Wots.lean`; the JS
//! signer is `loop/lib/wots.mjs`; `tools/wots-difftest.mjs` compares all three.
//!
//! n = 32, w = 16, 64 message digits + 3 checksum digits = 67 chains. Signature: seed ‖ 67 × 32.
//!   F(seed, i, j, x) = SHA-256("CALM-WOTS-F" ‖ seed ‖ i ‖ j ‖ x)
//!   K = SHA-256("CALM-WOTS-PK" ‖ seed ‖ end_0 ‖ … ‖ end_66)
//!   m = SHA-256("CALM-WOTS-MSG" ‖ seed ‖ message)
//! Generic over the hash, so the program uses the SHA-256 syscall and the host uses `Soft`.

pub const W: u8 = 16;
pub const LEN1: usize = 64;
pub const LEN: usize = 67;
pub const SIG_LEN: usize = 32 + LEN * 32;

pub(crate) const TAG_F: &[u8] = b"CALM-WOTS-F";
pub(crate) const TAG_PK: &[u8] = b"CALM-WOTS-PK";
const TAG_MSG: &[u8] = b"CALM-WOTS-MSG";
pub const GOV_TAG: &[u8] = b"calm-pq-gov-v01";
pub const MSG_LEN: usize = 15 + 32 + 32 + 4 + 80 + 32 + 32;
const _: () = assert!(GOV_TAG.len() == 15, "the proposal message layout assumes a 15-byte tag");

/// SHA-256 over the concatenation of `parts`.
pub trait Hasher {
    fn hashv(parts: &[&[u8]]) -> [u8; 32];
}

/// The portable SHA-256 in this crate.
pub struct Soft;
impl Hasher for Soft {
    fn hashv(parts: &[&[u8]]) -> [u8; 32] {
        crate::sha256::hashv(parts)
    }
}

/// Lean `Wots.digits`: the 64 nibbles of the digest, high first, then the checksum Σ(15 − d) as 3 nibbles.
pub fn digits<H: Hasher>(seed: &[u8], message: &[u8]) -> [u8; LEN] {
    let m = H::hashv(&[TAG_MSG, seed, message]);
    let mut d = [0u8; LEN];
    let mut c: u32 = 0;
    for (i, b) in m.iter().enumerate() {
        d[2 * i] = b >> 4;
        d[2 * i + 1] = b & 15;
        c += (W - 1 - (b >> 4)) as u32 + (W - 1 - (b & 15)) as u32;
    }
    d[64] = ((c >> 8) & 15) as u8;
    d[65] = ((c >> 4) & 15) as u8;
    d[66] = (c & 15) as u8;
    d
}

/// Lean `Wots.recoverKey`, in place: each signature block is run to the end of its chain, then the
/// seed and the ends (now contiguous in `sig`) are hashed into the key. `sig` is left holding the ends.
pub fn recover_key_in_place<H: Hasher>(sig: &mut [u8], message: &[u8]) -> Option<[u8; 32]> {
    if sig.len() != SIG_LEN {
        return None;
    }
    let (seed_part, blocks) = sig.split_at_mut(32);
    let seed: [u8; 32] = seed_part.try_into().ok()?;
    let d = digits::<H>(&seed, message);
    // F's input, TAG_F ‖ seed ‖ i ‖ j ‖ x, kept in one buffer: one slice per hash is the cheapest
    // syscall (the SHA-256 syscall charges per slice as well as per byte)
    const T: usize = TAG_F.len();
    let mut buf = [0u8; T + 32 + 2 + 32];
    buf[..T].copy_from_slice(TAG_F);
    buf[T..T + 32].copy_from_slice(&seed);
    for i in 0..LEN {
        let x = &mut blocks[i * 32..i * 32 + 32];
        buf[T + 32] = i as u8;
        buf[T + 34..].copy_from_slice(x);
        for j in d[i]..W - 1 {
            buf[T + 33] = j;
            let y = H::hashv(&[&buf]);
            buf[T + 34..].copy_from_slice(&y);
        }
        x.copy_from_slice(&buf[T + 34..]);
    }
    Some(H::hashv(&[TAG_PK, &seed, blocks]))
}

/// Does `sig` sign `message` under the committed key `key`?
pub fn verify<H: Hasher>(key: &[u8; 32], sig: &mut [u8], message: &[u8]) -> bool {
    recover_key_in_place::<H>(sig, message).as_ref() == Some(key)
}

/// Lean `Wots.proposalMessage`: what a proposal signs. The new generation's number, its genome and
/// certificate hash, and the hash of the next one-time key, bound to this program and this pool.
pub fn proposal_message(program_id: &[u8; 32], pool: &[u8; 32], gen: u32, genome: &[u8; 80], cert: &[u8; 32], next_key: &[u8; 32]) -> [u8; MSG_LEN] {
    let mut m = [0u8; MSG_LEN];
    let mut o = 0;
    for part in [GOV_TAG, program_id.as_slice(), pool.as_slice(), &gen.to_le_bytes(), genome.as_slice(), cert.as_slice(), next_key.as_slice()] {
        m[o..o + part.len()].copy_from_slice(part);
        o += part.len();
    }
    m
}

/// Key generation and signing, for tests and the differential harness (the loop signs in JS,
/// `loop/lib/wots.mjs`, with the same derivation). Not used by the program.
pub mod testing {
    use super::*;
    fn u32le(k: u32) -> [u8; 4] {
        k.to_le_bytes()
    }
    fn chain<H: Hasher>(seed: &[u8; 32], i: usize, x: [u8; 32], start: u8, steps: u8) -> [u8; 32] {
        let mut y = x;
        for j in start..start + steps {
            y = H::hashv(&[TAG_F, seed, &[i as u8], &[j], &y]);
        }
        y
    }
    fn parts<H: Hasher>(master: &[u8], k: u32) -> ([u8; 32], [[u8; 32]; LEN]) {
        let seed = H::hashv(&[b"CALM-WOTS-SEED", master, &u32le(k)]);
        let mut sk = [[0u8; 32]; LEN];
        for (i, s) in sk.iter_mut().enumerate() {
            *s = H::hashv(&[b"CALM-WOTS-SK", master, &u32le(k), &[i as u8]]);
        }
        (seed, sk)
    }
    /// The hash K of one-time key `k` derived from `master`.
    pub fn key<H: Hasher>(master: &[u8], k: u32) -> [u8; 32] {
        let (seed, sk) = parts::<H>(master, k);
        let mut ends = [0u8; LEN * 32];
        for i in 0..LEN {
            ends[i * 32..i * 32 + 32].copy_from_slice(&chain::<H>(&seed, i, sk[i], 0, W - 1));
        }
        H::hashv(&[TAG_PK, &seed, &ends])
    }
    pub fn sign<H: Hasher>(master: &[u8], k: u32, message: &[u8]) -> [u8; SIG_LEN] {
        let (seed, sk) = parts::<H>(master, k);
        let d = digits::<H>(&seed, message);
        let mut out = [0u8; SIG_LEN];
        out[..32].copy_from_slice(&seed);
        for i in 0..LEN {
            out[32 + i * 32..64 + i * 32].copy_from_slice(&chain::<H>(&seed, i, sk[i], 0, d[i]));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::{testing, verify, proposal_message, Soft, SIG_LEN};
    #[test]
    fn sign_verify_tamper() {
        let master = [7u8; 32];
        let k0 = testing::key::<Soft>(&master, 0);
        let k1 = testing::key::<Soft>(&master, 1);
        let m = proposal_message(&[0; 32], &[1; 32], 2, &[3; 80], &[4; 32], &k1);
        let s = testing::sign::<Soft>(&master, 0, &m);
        assert!(verify::<Soft>(&k0, &mut s.clone(), &m));
        assert!(!verify::<Soft>(&k1, &mut s.clone(), &m));
        let mut bad = m;
        bad[100] ^= 1;
        assert!(!verify::<Soft>(&k0, &mut s.clone(), &bad));
        let mut t = s;
        t[SIG_LEN - 1] ^= 1;
        assert!(!verify::<Soft>(&k0, &mut t, &m));
        assert!(!verify::<Soft>(&k0, &mut [0u8; 10], &m));
    }
    #[test]
    fn matches_the_js_signer() {
        // loop/lib/wots.mjs: keyAt(7×32, 3).key, and SHA-256 of sign(7×32, 3, "calm")
        let k = testing::key::<Soft>(&[7u8; 32], 3);
        let s = testing::sign::<Soft>(&[7u8; 32], 3, b"calm");
        let h = |b: [u8; 32]| {
            let mut o = [0u8; 64];
            for (i, x) in b.iter().enumerate() {
                o[2 * i] = b"0123456789abcdef"[(x >> 4) as usize];
                o[2 * i + 1] = b"0123456789abcdef"[(x & 15) as usize];
            }
            o
        };
        assert_eq!(&h(k), b"0ae7faf079a02b0ea8a80180c4b97fa01591ae1ac07865c1c8c5acec4d8fb2e1");
        assert_eq!(&h(crate::sha256::hashv(&[&s])), b"1b2a8f5eed008bdb21c0a4c9abd441b75b79e4c7037d6923a5c56504c06936e6");
    }
}
