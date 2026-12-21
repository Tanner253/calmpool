//! Pool math. Mirrors `proofs/Eidos/Pool.lean`: every `None` here is a `none` there.
use crate::fee::{fee_of, Dir};
use crate::genome::Genome;
use crate::{FEE_DEN, IMPACT_CAP, MIN_LIQ, SIG_CAP};

const U64_LIM: u128 = 1u128 << 64;

/// Lean `Sig`: volatility and drift in basis points, and the decay anchor slot.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Sig {
    pub vol: u32,
    pub drift: i32,
    pub anchor: u64,
}

/// Lean `Pool`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Pool {
    pub ra: u64,
    pub rb: u64,
    pub supply: u64,
    pub sig: Sig,
}

/// Lean `shr`.
fn shr(v: u32, n: u64) -> u32 {
    if n >= 32 {
        0
    } else {
        v >> n
    }
}

/// Lean `shrI`: shift the magnitude, keep the sign.
fn shr_i(d: i32, n: u64) -> i32 {
    if d >= 0 {
        shr(d as u32, n) as i32
    } else {
        -(shr(d.unsigned_abs(), n) as i64) as i32
    }
}

/// Lean `decay`: halve both signals once per elapsed half-life.
pub fn decay(hl: u32, s: Sig, now: u64) -> Sig {
    if now <= s.anchor {
        return s;
    }
    let n = (now - s.anchor).checked_div(hl as u64).unwrap_or(0);
    if n == 0 {
        return s;
    }
    Sig { vol: shr(s.vol, n), drift: shr_i(s.drift, n), anchor: s.anchor + n * hl as u64 }
}

/// Lean `clampI`.
fn clamp_i(d: i64) -> i32 {
    d.clamp(-(SIG_CAP as i64), SIG_CAP as i64) as i32
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SwapResult {
    pub pool: Pool,
    pub out: u64,
    pub fee_amt: u64,
    pub fee: u32,
}

/// Lean `swapCore`.
pub fn swap(g: &Genome, p: &Pool, dir: Dir, amt_in: u64, min_out: u64, now: u64) -> Option<SwapResult> {
    let s = decay(g.half_life, p.sig, now);
    let f = fee_of(g, s.vol, s.drift, dir);
    let (x, y) = match dir {
        Dir::AToB => (p.ra as u128, p.rb as u128),
        Dir::BToA => (p.rb as u128, p.ra as u128),
    };
    let a = amt_in as u128;
    if a == 0 || x == 0 || y == 0 || U64_LIM <= x + a {
        return None;
    }
    let fee_amt = (a * f as u128 + (FEE_DEN as u128 - 1)) / FEE_DEN as u128;
    let e = a.saturating_sub(fee_amt);
    let out = e * y / (x + e);
    if out == 0 || out < min_out as u128 {
        return None;
    }
    let impact = core::cmp::min(a * 20_000 / x, IMPACT_CAP as u128) as u64;
    let sgn: i64 = if dir.up() { impact as i64 } else { -(impact as i64) };
    let s2 = Sig {
        vol: core::cmp::min(s.vol as u64 + impact, SIG_CAP as u64) as u32,
        drift: clamp_i(s.drift as i64 + sgn),
        anchor: s.anchor,
    };
    let (nx, ny) = ((x + a) as u64, (y - out) as u64);
    let pool = match dir {
        Dir::AToB => Pool { ra: nx, rb: ny, supply: p.supply, sig: s2 },
        Dir::BToA => Pool { ra: ny, rb: nx, supply: p.supply, sig: s2 },
    };
    Some(SwapResult { pool, out: out as u64, fee_amt: fee_amt as u64, fee: f })
}

/// Integer square root, floor. Lean `Nat.sqrt`.
pub fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let bits = 128 - n.leading_zeros();
    let mut x: u128 = 1u128 << bits.div_ceil(2);
    loop {
        let y = (x + n / x) / 2;
        if y >= x {
            return x;
        }
        x = y;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AddResult {
    pub pool: Pool,
    pub a_in: u64,
    pub b_in: u64,
    pub shares: u64,
}

/// Lean `ceilDiv`.
fn ceil_div(a: u128, b: u128) -> u128 {
    (a + b - 1) / b
}

/// Lean `addLiq`.
pub fn add_liquidity(p: &Pool, max_a: u64, max_b: u64, min_sh: u64) -> Option<AddResult> {
    if p.supply == 0 {
        if max_a == 0 || max_b == 0 {
            return None;
        }
        let s = isqrt(max_a as u128 * max_b as u128) as u64;
        if s <= MIN_LIQ || s - MIN_LIQ < min_sh {
            return None;
        }
        return Some(AddResult {
            pool: Pool { ra: max_a, rb: max_b, supply: s, sig: p.sig },
            a_in: max_a,
            b_in: max_b,
            shares: s - MIN_LIQ,
        });
    }
    if p.ra == 0 || p.rb == 0 {
        return None;
    }
    let (ra, rb, sup) = (p.ra as u128, p.rb as u128, p.supply as u128);
    let sh = core::cmp::min(max_a as u128 * sup / ra, max_b as u128 * sup / rb);
    if sh == 0 || sh < min_sh as u128 {
        return None;
    }
    let a_in = ceil_div(sh * ra, sup);
    let b_in = ceil_div(sh * rb, sup);
    if U64_LIM <= ra + a_in || U64_LIM <= rb + b_in || U64_LIM <= sup + sh {
        return None;
    }
    Some(AddResult {
        pool: Pool { ra: (ra + a_in) as u64, rb: (rb + b_in) as u64, supply: (sup + sh) as u64, sig: p.sig },
        a_in: a_in as u64,
        b_in: b_in as u64,
        shares: sh as u64,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RemoveResult {
    pub pool: Pool,
    pub a_out: u64,
    pub b_out: u64,
}

/// Lean `removeLiq`.
pub fn remove_liquidity(p: &Pool, sh: u64, min_a: u64, min_b: u64) -> Option<RemoveResult> {
    if sh == 0 || (p.supply as u128) < sh as u128 + MIN_LIQ as u128 {
        return None;
    }
    let (ra, rb, sup) = (p.ra as u128, p.rb as u128, p.supply as u128);
    let a_out = (sh as u128 * ra / sup) as u64;
    let b_out = (sh as u128 * rb / sup) as u64;
    if a_out < min_a || b_out < min_b || (a_out == 0 && b_out == 0) {
        return None;
    }
    Some(RemoveResult {
        pool: Pool { ra: p.ra - a_out, rb: p.rb - b_out, supply: p.supply - sh, sig: p.sig },
        a_out,
        b_out,
    })
}
