//! Eidos core: the genome decoder, the fee interpreter and the pool math.
//!
//! This crate is the Rust side of the Lean model in `proofs/Eidos/`. Each function names the Lean
//! definition it mirrors, and `difftest/` compares the two on millions of random inputs. It is
//! `no_std` with no dependencies so the on-chain program, the simulator and the tests all run the
//! same code.
#![no_std]

pub mod genome;
pub mod fee;
pub mod pool;
pub mod gov;
pub mod sha256;
pub mod wots;

pub use fee::{fee_of, Dir};
pub use genome::{decode, Genome, Point, GENOME_LEN};
pub use pool::{add_liquidity, decay, remove_liquidity, swap, AddResult, Pool, RemoveResult, Sig, SwapResult};

/// Fees are parts per million (Lean `FEE_DEN`).
pub const FEE_DEN: u64 = 1_000_000;
/// The protocol envelope (Lean `MIN_FEE`, `MAX_FEE`).
pub const MIN_FEE: u32 = 100;
pub const MAX_FEE: u32 = 100_000;
/// Signal cap in basis points (Lean `SIG_CAP`).
pub const SIG_CAP: u32 = 1_000_000;
/// Per-swap signal cap in basis points (Lean `IMPACT_CAP`).
pub const IMPACT_CAP: u64 = 20_000;
pub const HL_MIN: u32 = 10;
pub const HL_MAX: u32 = 216_000;
/// LP shares locked at the first deposit (Lean `MIN_LIQ`).
pub const MIN_LIQ: u64 = 1_000;
