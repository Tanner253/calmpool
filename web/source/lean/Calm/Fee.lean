/-
  The fee interpreter: two piecewise-linear curves and a clamp.

    fee = clamp(V(vol) ± D(|drift|), feeMin, feeMax)

  V is read from the volatility curve. D is read from the drift curve: a trade that pushes the
  price further in the direction of the recent move pays V + D; a trade against the move pays
  V - D * rebate / 100 (floored at 0 before the clamp).
-/
import Calm.Basic

namespace Calm

/-- Linear interpolation between (x0, y0) and (x1, y1), floored. Used only when x0 < s < x1. -/
def lerp (x0 y0 x1 y1 s : Nat) : Nat :=
  if y0 ≤ y1 then y0 + (y1 - y0) * (s - x0) / (x1 - x0)
  else y0 - (y0 - y1) * (s - x0) / (x1 - x0)

/-- Piecewise-linear curve: flat before the first point and after the last. -/
def interp : List Point → Nat → Nat
  | [], _ => 0
  | [p], _ => p.y
  | p :: q :: rest, s =>
    if s ≤ p.x then p.y
    else if s < q.x then lerp p.x p.y q.x q.y s
    else interp (q :: rest) s

def clampFee (r lo hi : Nat) : Nat := if r < lo then lo else if hi < r then hi else r

inductive Dir
  | aToB
  | bToA
deriving Repr, DecidableEq

/-- True when the trade raises the price of A in B (B in, A out). -/
def Dir.up : Dir → Bool
  | .aToB => false
  | .bToA => true

def feeRaw (g : Genome) (vol : Nat) (drift : Int) (dir : Dir) : Nat :=
  let v := interp g.vol vol
  let d := interp g.drift drift.natAbs
  if drift = 0 then v
  else if decide (0 < drift) = dir.up then v + d
  else v - d * g.rebate / 100

/-- The fee in parts per million charged on a swap. -/
def feeOf (g : Genome) (vol : Nat) (drift : Int) (dir : Dir) : Nat :=
  clampFee (feeRaw g vol drift dir) g.feeMin g.feeMax

/-! ### The fee stays in its bounds, for every genome the program accepts -/

theorem clampFee_bounds {r lo hi : Nat} (h : lo ≤ hi) : lo ≤ clampFee r lo hi ∧ clampFee r lo hi ≤ hi := by
  unfold clampFee; split <;> (try split) <;> omega

/-- For every genome the program accepts, at every volatility, drift and direction: the fee lies
    inside the genome's own bounds, and those lie inside the protocol envelope [0.01%, 10%]. -/
theorem fee_bounds {g : Genome} (hv : valid g = true) (vol : Nat) (drift : Int) (dir : Dir) :
    MIN_FEE ≤ g.feeMin ∧ g.feeMin ≤ feeOf g vol drift dir ∧ feeOf g vol drift dir ≤ g.feeMax ∧
    g.feeMax ≤ MAX_FEE := by
  have hb := valid_bounds hv
  have hc := clampFee_bounds (r := feeRaw g vol drift dir) hb.2.2.1
  exact ⟨hb.2.1, hc.1, hc.2, hb.2.2.2.1⟩

/-- The fee rate is always below 100%, so a swap can never be charged its whole input. -/
theorem fee_lt_den {g : Genome} (hv : valid g = true) (vol : Nat) (drift : Int) (dir : Dir) :
    feeOf g vol drift dir < FEE_DEN := by
  have := fee_bounds hv vol drift dir
  simp only [MAX_FEE, FEE_DEN] at *
  omega

/-! ### Monotone curves give a fee that never falls as volatility rises -/

/-- Breakpoint y-values never decrease. Checked per genome by `decide` in each certificate. -/
def ysMono : List Point → Bool
  | p :: q :: rest => decide (p.y ≤ q.y) && ysMono (q :: rest)
  | _ => true

theorem lerp_ge {x0 y0 x1 y1 s : Nat} (h : y0 ≤ y1) : y0 ≤ lerp x0 y0 x1 y1 s := by
  unfold lerp; simp [h]

theorem lerp_le {x0 y0 x1 y1 s : Nat} (h : y0 ≤ y1) (hs : s ≤ x1) (hx : x0 < x1) :
    lerp x0 y0 x1 y1 s ≤ y1 := by
  unfold lerp
  simp only [h, ite_true]
  have h1 : (y1 - y0) * (s - x0) ≤ (y1 - y0) * (x1 - x0) := Nat.mul_le_mul_left _ (by omega)
  have h2 : (y1 - y0) * (s - x0) / (x1 - x0) ≤ (y1 - y0) * (x1 - x0) / (x1 - x0) :=
    Nat.div_le_div_right h1
  have h3 : (y1 - y0) * (x1 - x0) / (x1 - x0) = y1 - y0 := Nat.mul_div_cancel _ (by omega)
  omega

theorem lerp_mono {x0 y0 x1 y1 s t : Nat} (h : y0 ≤ y1) (hst : s ≤ t) :
    lerp x0 y0 x1 y1 s ≤ lerp x0 y0 x1 y1 t := by
  unfold lerp
  simp only [h, ite_true]
  have h1 : (y1 - y0) * (s - x0) ≤ (y1 - y0) * (t - x0) := Nat.mul_le_mul_left _ (by omega)
  have h2 : (y1 - y0) * (s - x0) / (x1 - x0) ≤ (y1 - y0) * (t - x0) / (x1 - x0) :=
    Nat.div_le_div_right h1
  omega

theorem interp_ge_head (p : Point) (rest : List Point) (hx : xsIncreasing (p :: rest) = true)
    (hy : ysMono (p :: rest) = true) (s : Nat) : p.y ≤ interp (p :: rest) s := by
  induction rest generalizing p with
  | nil => simp [interp]
  | cons q rest ih =>
    simp only [xsIncreasing, ysMono, Bool.and_eq_true, decide_eq_true_eq] at hx hy
    simp only [interp]
    split
    · exact Nat.le_refl _
    · split
      · exact lerp_ge hy.1
      · exact Nat.le_trans hy.1 (ih q hx.2 hy.2)

theorem interp_mono (l : List Point) (hx : xsIncreasing l = true) (hy : ysMono l = true)
    {s t : Nat} (hst : s ≤ t) : interp l s ≤ interp l t := by
  induction l with
  | nil => simp [interp]
  | cons p rest ih =>
    cases rest with
    | nil => simp [interp]
    | cons q rest' =>
      have hx' := hx
      have hy' := hy
      simp only [xsIncreasing, ysMono, Bool.and_eq_true, decide_eq_true_eq] at hx' hy'
      have ihq := ih hx'.2 hy'.2
      by_cases hs : s ≤ p.x
      · have e : interp (p :: q :: rest') s = p.y := by simp [interp, hs]
        rw [e]; exact interp_ge_head p (q :: rest') hx hy t
      · have ht : ¬ t ≤ p.x := by omega
        by_cases hsq : s < q.x
        · have es : interp (p :: q :: rest') s = lerp p.x p.y q.x q.y s := by simp [interp, hs, hsq]
          rw [es]
          by_cases htq : t < q.x
          · have et : interp (p :: q :: rest') t = lerp p.x p.y q.x q.y t := by simp [interp, ht, htq]
            rw [et]; exact lerp_mono hy'.1 hst
          · have et : interp (p :: q :: rest') t = interp (q :: rest') t := by simp [interp, ht, htq]
            rw [et]
            exact Nat.le_trans (lerp_le hy'.1 (by omega) hx'.1) (interp_ge_head q rest' hx'.2 hy'.2 t)
        · have htq : ¬ t < q.x := by omega
          have es : interp (p :: q :: rest') s = interp (q :: rest') s := by simp [interp, hs, hsq]
          have et : interp (p :: q :: rest') t = interp (q :: rest') t := by simp [interp, ht, htq]
          rw [es, et]; exact ihq

theorem clampFee_mono {r1 r2 lo hi : Nat} (hl : lo ≤ hi) (h : r1 ≤ r2) :
    clampFee r1 lo hi ≤ clampFee r2 lo hi := by
  unfold clampFee; split <;> split <;> (try split) <;> (try split) <;> omega

theorem feeRaw_mono_vol (g : Genome) (hx : xsIncreasing g.vol = true) (hy : ysMono g.vol = true)
    {v1 v2 : Nat} (h : v1 ≤ v2) (drift : Int) (dir : Dir) :
    feeRaw g v1 drift dir ≤ feeRaw g v2 drift dir := by
  have hi := interp_mono g.vol hx hy h
  unfold feeRaw
  simp only
  split
  · exact hi
  · split <;> omega

/-- If the volatility curve rises, the fee never falls as volatility rises (drift and direction fixed). -/
theorem fee_mono_vol {g : Genome} (hv : valid g = true) (hy : ysMono g.vol = true)
    {v1 v2 : Nat} (h : v1 ≤ v2) (drift : Int) (dir : Dir) :
    feeOf g v1 drift dir ≤ feeOf g v2 drift dir :=
  clampFee_mono (valid_bounds hv).2.2.1 (feeRaw_mono_vol g (valid_curves hv).1 hy h drift dir)

/-- For every genome: a trade that pushes the price further along the recent move never pays
    less than the opposite trade at the same moment. -/
theorem with_move_pays_more {g : Genome} (hv : valid g = true) (vol : Nat) (drift : Int)
    (hd : drift ≠ 0) :
    feeOf g vol drift (if 0 < drift then .aToB else .bToA) ≤
    feeOf g vol drift (if 0 < drift then .bToA else .aToB) := by
  apply clampFee_mono (valid_bounds hv).2.2.1
  unfold feeRaw
  by_cases hp : 0 < drift
  · simp [hp, hd, Dir.up]; omega
  · simp [hp, hd, Dir.up]; omega

end Calm
