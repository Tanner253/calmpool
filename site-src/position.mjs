// Your position in the pool, split into what you put in, fees earned and the price effect.
//
// The pool is constant-product (core/src/pool.rs) and keeps every fee in its reserves, so for a share
// L = sqrt(ra·rb)/supply grows only by fees (and by deposit/withdrawal rounding, which favours the
// pool). A deposit's sqrt(a·b) is the L its shares started at, times those shares; wallet.mjs
// position() sums it over the shares still held (`inv`). At the pool's price P (raw B per raw A),
// a holding whose invariant is l is worth 2·l·sqrt(P) in raw B, so:
//   now        = 2·shares·L·sqrt(P) = 2·shares·rb/supply   what the shares are worth
//   noFees     = 2·inv·sqrt(P)                             the same shares had no trade paid a fee
//   held       = basisA·P + basisB                         what you put in, at today's price
//   fees       = now − noFees    ≥ 0
//   priceMove  = noFees − held   ≤ 0 (impermanent loss: the pool sold some of the side that rose)
// Rounding: a deposit pays each side rounded up (at most one raw unit), so its sqrt(a·b) sits a hair above
// the pool's level and the fee figure can start a hair below zero: about (P + 1) raw B per deposit.
// Within that bound fees show as 0 and the rounding stays in the price effect, so the parts still add up.
// All in raw units of B. exact is false when the share account's history doesn't add up to its
// balance (shares moved by a plain transfer, or more history than was read): then only `now` and
// `held` are given, and their difference includes price moves.
export function splitPosition(p, pool) {
  const shares = Number(p.shares), supply = Number(pool.supply), ra = Number(pool.ra), rb = Number(pool.rb);
  if (!(shares > 0 && supply > 0 && ra > 0 && rb > 0)) return null;
  const P = rb / ra;
  const now = (2 * shares * rb) / supply;
  const held = Number(p.basisA) * P + Number(p.basisB);
  const diff = now - held;
  let exact = Boolean(p.complete) && Number(p.inv) > 0;
  let fees = exact ? now - 2 * Number(p.inv) * Math.sqrt(P) : NaN;
  const rounding = 2 * Math.max(1, Number(p.adds) || 1) * (P + 1);
  if (fees < 0 && fees >= -rounding) fees = 0;
  if (fees < 0) exact = false; // more than rounding: the history read doesn't describe these shares
  if (!exact) return { exact, now, held, diff };
  return { exact, now, held, diff, fees, priceMove: diff - fees };
}
