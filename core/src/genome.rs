//! Genome byte format and decoder. Mirrors `proofs/Eidos/Basic.lean`.
//!
//! ```text
//! off  len  field
//!   0    2  magic "EG"
//!   2    1  version 1
//!   3    1  rebate percent (0..=100)
//!   4    4  fee_min ppm
//!   8    4  fee_max ppm
//!  12    4  half_life slots
//!  16   32  volatility curve, 4 x (x bps, y ppm)
//!  48   32  drift curve, 4 x (x bps, y ppm)
//! ```
use crate::{HL_MAX, HL_MIN, MAX_FEE, MIN_FEE, SIG_CAP};

pub const GENOME_LEN: usize = 80;
pub const MAGIC: [u8; 2] = [0x45, 0x47];
pub const VERSION: u8 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Point {
    pub x: u32,
    pub y: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Genome {
    pub rebate: u8,
    pub fee_min: u32,
    pub fee_max: u32,
    pub half_life: u32,
    pub vol: [Point; 4],
    pub drift: [Point; 4],
}

/// Lean `rd32`.
fn rd32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

/// Lean `rdCurve`.
fn rd_curve(b: &[u8], o: usize) -> [Point; 4] {
    let mut c = [Point::default(); 4];
    for (i, p) in c.iter_mut().enumerate() {
        *p = Point { x: rd32(b, o + 8 * i), y: rd32(b, o + 8 * i + 4) };
    }
    c
}

/// Lean `xsIncreasing` and `curveOK`.
fn curve_ok(c: &[Point; 4]) -> bool {
    c.windows(2).all(|w| w[0].x < w[1].x) && c.iter().all(|p| p.x <= SIG_CAP && p.y <= MAX_FEE)
}

/// Lean `valid`: the protocol envelope.
pub fn valid(g: &Genome) -> bool {
    g.rebate <= 100
        && MIN_FEE <= g.fee_min
        && g.fee_min <= g.fee_max
        && g.fee_max <= MAX_FEE
        && HL_MIN <= g.half_life
        && g.half_life <= HL_MAX
        && curve_ok(&g.vol)
        && curve_ok(&g.drift)
}

/// Lean `decode`.
pub fn decode(b: &[u8]) -> Option<Genome> {
    if b.len() != GENOME_LEN || b[0] != MAGIC[0] || b[1] != MAGIC[1] || b[2] != VERSION {
        return None;
    }
    let g = Genome {
        rebate: b[3],
        fee_min: rd32(b, 4),
        fee_max: rd32(b, 8),
        half_life: rd32(b, 12),
        vol: rd_curve(b, 16),
        drift: rd_curve(b, 48),
    };
    if valid(&g) {
        Some(g)
    } else {
        None
    }
}

/// The inverse of `decode`, for tools that build genomes.
pub fn encode(g: &Genome) -> [u8; GENOME_LEN] {
    let mut b = [0u8; GENOME_LEN];
    b[0] = MAGIC[0];
    b[1] = MAGIC[1];
    b[2] = VERSION;
    b[3] = g.rebate;
    b[4..8].copy_from_slice(&g.fee_min.to_le_bytes());
    b[8..12].copy_from_slice(&g.fee_max.to_le_bytes());
    b[12..16].copy_from_slice(&g.half_life.to_le_bytes());
    for i in 0..4 {
        let o = 16 + 8 * i;
        b[o..o + 4].copy_from_slice(&g.vol[i].x.to_le_bytes());
        b[o + 4..o + 8].copy_from_slice(&g.vol[i].y.to_le_bytes());
        let o = 48 + 8 * i;
        b[o..o + 4].copy_from_slice(&g.drift[i].x.to_le_bytes());
        b[o + 4..o + 8].copy_from_slice(&g.drift[i].y.to_le_bytes());
    }
    b
}

/// Lean `ysMono` on the volatility curve: the certificate's monotonicity check.
pub fn vol_monotone(g: &Genome) -> bool {
    g.vol.windows(2).all(|w| w[0].y <= w[1].y)
}
