//! Genome governance. Mirrors the `propose`, `activate` and `cancel` arms of Lean `step`
//! in `proofs/Eidos/Gov.lean`.
use crate::genome::decode;

/// Lean `.propose`: the authority signs, the genome decodes, the certificate hash is 32 bytes.
/// Returns the slot at which the genome may be activated.
pub fn propose<K: PartialEq>(authority: &K, signer: Option<&K>, now: u64, timelock: u64, genome: &[u8], cert: &[u8]) -> Option<u64> {
    if signer == Some(authority) && decode(genome).is_some() && cert.len() == 32 {
        now.checked_add(timelock)
    } else {
        None
    }
}

/// Lean `.activate`: something is pending, the authority signs, and the timelock has passed.
pub fn may_activate<K: PartialEq>(authority: &K, signer: Option<&K>, now: u64, pending_eta: Option<u64>) -> bool {
    match pending_eta {
        None => false,
        Some(eta) => signer == Some(authority) && eta <= now,
    }
}

/// Lean `.cancel`: the authority signs and something is pending.
pub fn may_cancel<K: PartialEq>(authority: &K, signer: Option<&K>, pending: bool) -> bool {
    signer == Some(authority) && pending
}

/// Lean `.propose` with quantum-safe governance: besides the checks in `propose`, the next key hash
/// is 32 bytes and not zero, a key is committed, and `sig` is a valid WOTS+ signature under it of
/// `wots::proposal_message` for generation `generation + 1`. `sig` is used as scratch space.
#[allow(clippy::too_many_arguments)]
pub fn propose_pq<K: PartialEq, H: crate::wots::Hasher>(
    authority: &K,
    signer: Option<&K>,
    now: u64,
    timelock: u64,
    genome: &[u8],
    cert: &[u8],
    next: &[u8],
    pq_key: Option<&[u8; 32]>,
    sig: &mut [u8],
    program_id: &[u8; 32],
    pool: &[u8; 32],
    generation: u32,
) -> Option<u64> {
    if signer != Some(authority) || decode(genome).is_none() || cert.len() != 32 || next.len() != 32 || next.iter().all(|&b| b == 0) {
        return None;
    }
    let key = pq_key?;
    let m = crate::wots::proposal_message(program_id, pool, generation.checked_add(1)?, genome.try_into().ok()?, cert.try_into().ok()?, next.try_into().ok()?);
    if !crate::wots::verify::<H>(key, sig, &m) {
        return None;
    }
    now.checked_add(timelock)
}
