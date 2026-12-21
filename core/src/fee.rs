//! The fee interpreter. Mirrors `proofs/Eidos/Fee.lean`.
use crate::genome::{Genome, Point};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dir {
    /// Sell A for B.
    AToB,
    /// Sell B for A.
    BToA,
}

impl Dir {
    /// Lean `Dir.up`: true when the trade raises the price of A in B.
    pub fn up(self) -> bool {
        matches!(self, Dir::BToA)
    }
}

/// Lean `lerp`. Called only with x0 < s < x1.
fn lerp(x0: u64, y0: u64, x1: u64, y1: u64, s: u64) -> u64 {
    if y0 <= y1 {
        y0 + (y1 - y0) * (s - x0) / (x1 - x0)
    } else {
        y0 - (y0 - y1) * (s - x0) / (x1 - x0)
    }
}

/// Lean `interp` on a 4-point curve.
pub fn interp(c: &[Point; 4], s: u32) -> u32 {
    let s = s as u64;
    let mut i = 0;
    loop {
        if i == 3 {
            return c[3].y;
        }
        let (p, q) = (c[i], c[i + 1]);
        if s <= p.x as u64 {
            return p.y;
        }
        if s < q.x as u64 {
            return lerp(p.x as u64, p.y as u64, q.x as u64, q.y as u64, s) as u32;
        }
        i += 1;
    }
}

/// Lean `clampFee`.
fn clamp_fee(r: u64, lo: u64, hi: u64) -> u64 {
    if r < lo {
        lo
    } else if hi < r {
        hi
    } else {
        r
    }
}

/// Lean `feeRaw`.
pub fn fee_raw(g: &Genome, vol: u32, drift: i32, dir: Dir) -> u64 {
    let v = interp(&g.vol, vol) as u64;
    let d = interp(&g.drift, drift.unsigned_abs()) as u64;
    if drift == 0 {
        v
    } else if (drift > 0) == dir.up() {
        v + d
    } else {
        v.saturating_sub(d * g.rebate as u64 / 100)
    }
}

/// Lean `feeOf`: the fee in parts per million.
pub fn fee_of(g: &Genome, vol: u32, drift: i32, dir: Dir) -> u32 {
    clamp_fee(fee_raw(g, vol, drift, dir), g.fee_min as u64, g.fee_max as u64) as u32
}
