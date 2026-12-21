/-
  The pool: a constant-product market for two SPL tokens A and B, with a fee set by the genome.

  This file is the model of `core/src/pool.rs`. Every function here returns `none` exactly where
  the Rust returns an error, including u64 overflow, so the two can be compared input for input.
-/
import Calm.Fee

namespace Calm

/-- Market signals kept in the pool account. `vol` and `drift` are in basis points. -/
structure Sig where
  vol    : Nat
  drift  : Int
  anchor : Nat
deriving Repr, DecidableEq

structure Pool where
  ra     : Nat
  rb     : Nat
  supply : Nat
  sig    : Sig
deriving Repr, DecidableEq

def shr (v n : Nat) : Nat := if 32 ≤ n then 0 else v >>> n

def shrI (d : Int) (n : Nat) : Int :=
  if 0 ≤ d then ((shr d.toNat n : Nat) : Int) else -((shr (-d).toNat n : Nat) : Int)

/-- Halve both signals once per elapsed half-life. -/
def decay (hl : Nat) (s : Sig) (now : Nat) : Sig :=
  if now ≤ s.anchor then s else
  let n := (now - s.anchor) / hl
  if n = 0 then s else
  { vol := shr s.vol n, drift := shrI s.drift n, anchor := s.anchor + n * hl }

def clampI (d : Int) : Int := max (-(SIG_CAP : Int)) (min (SIG_CAP : Int) d)

structure SwapResult where
  pool   : Pool
  out    : Nat
  feeAmt : Nat
  fee    : Nat
deriving Repr

def inRes (p : Pool) : Dir → Nat
  | .aToB => p.ra
  | .bToA => p.rb

def outRes (p : Pool) : Dir → Nat
  | .aToB => p.rb
  | .bToA => p.ra

def withRes (p : Pool) (dir : Dir) (x y : Nat) (s : Sig) : Pool :=
  match dir with
  | .aToB => { p with ra := x, rb := y, sig := s }
  | .bToA => { p with ra := y, rb := x, sig := s }

/-- One swap of `amtIn` of the input token. The fee is charged on the input, rounded up;
    the output is rounded down. -/
def swapCore (g : Genome) (p : Pool) (dir : Dir) (amtIn minOut now : Nat) : Option SwapResult :=
  let s := decay g.halfLife p.sig now
  let f := feeOf g s.vol s.drift dir
  let x := inRes p dir
  let y := outRes p dir
  if amtIn = 0 ∨ x = 0 ∨ y = 0 ∨ U64_LIM ≤ x + amtIn then none else
  let feeAmt := (amtIn * f + (FEE_DEN - 1)) / FEE_DEN
  let e := amtIn - feeAmt
  let out := e * y / (x + e)
  if out = 0 ∨ out < minOut then none else
  let impact := min (amtIn * 20000 / x) IMPACT_CAP
  let sgn : Int := if dir.up then (impact : Int) else -(impact : Int)
  let s' : Sig := { vol := min (s.vol + impact) SIG_CAP, drift := clampI (s.drift + sgn), anchor := s.anchor }
  some { pool := withRes p dir (x + amtIn) (y - out) s', out := out, feeAmt := feeAmt, fee := f }

/-! ### Swap theorems -/

theorem withRes_supply (p : Pool) (dir : Dir) (x y : Nat) (s : Sig) :
    (withRes p dir x y s).supply = p.supply := by cases dir <;> rfl

theorem withRes_in (p : Pool) (dir : Dir) (x y : Nat) (s : Sig) :
    inRes (withRes p dir x y s) dir = x := by cases dir <;> rfl

theorem withRes_out (p : Pool) (dir : Dir) (x y : Nat) (s : Sig) :
    outRes (withRes p dir x y s) dir = y := by cases dir <;> rfl

theorem prod_eq (p : Pool) (dir : Dir) : p.ra * p.rb = inRes p dir * outRes p dir := by
  cases dir <;> simp [inRes, outRes, Nat.mul_comm]

/-- The arithmetic heart: with the fee kept in the pool, x·y never falls. -/
theorem k_core (x y amtIn feeAmt : Nat) (hf : feeAmt ≤ amtIn) :
    x * y ≤ (x + amtIn) * (y - (amtIn - feeAmt) * y / (x + (amtIn - feeAmt))) := by
  generalize he : amtIn - feeAmt = e
  have hea : e ≤ amtIn := by omega
  generalize ho : e * y / (x + e) = out
  have h1 : out * (x + e) ≤ e * y := by rw [← ho]; exact Nat.div_mul_le_self _ _
  have h2 : (x + e) * (y - out) = (x + e) * y - (x + e) * out := Nat.mul_sub _ _ _
  have h3 : (x + e) * y = x * y + e * y := Nat.add_mul _ _ _
  have h4 : (x + e) * out = out * (x + e) := Nat.mul_comm _ _
  have h5 : (x + e) * (y - out) ≤ (x + amtIn) * (y - out) := Nat.mul_le_mul_right _ (by omega)
  omega

/-- The output is strictly less than the output reserve, so a swap never empties the pool. -/
theorem out_lt (x y e : Nat) (hx : 0 < x) (hy : 0 < y) : e * y / (x + e) < y := by
  rw [Nat.div_lt_iff_lt_mul (by omega)]
  have : e * y < y * (x + e) := by
    rw [Nat.mul_add, Nat.mul_comm y e]
    have : 0 < y * x := Nat.mul_pos hy hx
    omega
  exact this

theorem feeAmt_le (amtIn f : Nat) (hf : f < FEE_DEN) : (amtIn * f + (FEE_DEN - 1)) / FEE_DEN ≤ amtIn := by
  rw [Nat.div_le_iff_le_mul_add_pred (by simp [FEE_DEN])]
  have : amtIn * f ≤ amtIn * (FEE_DEN - 1) := Nat.mul_le_mul_left _ (by omega)
  have e : amtIn * (FEE_DEN - 1) + (FEE_DEN - 1) = (amtIn + 1) * (FEE_DEN - 1) := by
    rw [Nat.add_mul, Nat.one_mul]
  simp only [FEE_DEN] at *
  omega

/-- The fee actually charged is at least the quoted rate (rounded up, never down). -/
theorem feeAmt_ge (amtIn f : Nat) : amtIn * f ≤ (amtIn * f + (FEE_DEN - 1)) / FEE_DEN * FEE_DEN := by
  have := Nat.lt_div_mul_add (a := amtIn * f + (FEE_DEN - 1)) (b := FEE_DEN) (by simp [FEE_DEN])
  simp only [FEE_DEN] at *
  omega

/-- Everything a successful swap guarantees, for any genome the program accepts. -/
theorem swap_safe {g : Genome} (hv : valid g = true) {p : Pool} {dir : Dir}
    {amtIn minOut now : Nat} {r : SwapResult}
    (h : swapCore g p dir amtIn minOut now = some r) :
    -- k = A·B never decreases
    p.ra * p.rb ≤ r.pool.ra * r.pool.rb ∧
    -- no LP shares are minted or burned
    r.pool.supply = p.supply ∧
    -- conservation: the pool receives exactly amtIn and pays exactly out
    inRes r.pool dir = inRes p dir + amtIn ∧
    outRes r.pool dir + r.out = outRes p dir ∧
    -- the output reserve stays positive
    0 < outRes r.pool dir ∧
    -- the fee rate is inside the genome's bounds, which are inside the protocol's
    MIN_FEE ≤ g.feeMin ∧ g.feeMin ≤ r.fee ∧ r.fee ≤ g.feeMax ∧ g.feeMax ≤ MAX_FEE ∧
    -- the fee taken is at least the rate times the input
    amtIn * r.fee ≤ r.feeAmt * FEE_DEN ∧
    -- the user gets at least what they asked for
    minOut ≤ r.out := by
  unfold swapCore at h
  simp only at h
  split at h
  · contradiction
  · rename_i hc
    split at h
    · contradiction
    · rename_i hc2
      simp only [Option.some.injEq] at h
      subst h
      dsimp only
      have hfb := fee_bounds hv (decay g.halfLife p.sig now).vol (decay g.halfLife p.sig now).drift dir
      have hflt := fee_lt_den hv (decay g.halfLife p.sig now).vol (decay g.halfLife p.sig now).drift dir
      have hfa := feeAmt_le amtIn _ hflt
      refine ⟨?_, withRes_supply .., ?_, ?_, ?_, hfb.1, hfb.2.1, hfb.2.2.1, hfb.2.2.2, feeAmt_ge _ _, by omega⟩
      · rw [prod_eq p dir, prod_eq _ dir, withRes_in, withRes_out]
        exact k_core _ _ _ _ hfa
      · rw [withRes_in]
      · rw [withRes_out]
        have := out_lt (inRes p dir) (outRes p dir) (amtIn - (amtIn * feeOf g (decay g.halfLife p.sig now).vol (decay g.halfLife p.sig now).drift dir + (FEE_DEN - 1)) / FEE_DEN) (by omega) (by omega)
        omega
      · rw [withRes_out]
        have := out_lt (inRes p dir) (outRes p dir) (amtIn - (amtIn * feeOf g (decay g.halfLife p.sig now).vol (decay g.halfLife p.sig now).drift dir + (FEE_DEN - 1)) / FEE_DEN) (by omega) (by omega)
        omega

/-! ### Liquidity -/

def ceilDiv (a b : Nat) : Nat := (a + b - 1) / b

structure AddResult where
  pool   : Pool
  aIn    : Nat
  bIn    : Nat
  shares : Nat
deriving Repr

/-- Deposit up to (maxA, maxB). The first deposit mints √(a·b) shares and locks MIN_LIQ of them;
    later deposits mint the largest proportional amount and round the tokens taken up. -/
def addLiq (p : Pool) (maxA maxB minSh : Nat) : Option AddResult :=
  if p.supply = 0 then
    if maxA = 0 ∨ maxB = 0 then none else
    let s := Nat.sqrt (maxA * maxB)
    if s ≤ MIN_LIQ ∨ s - MIN_LIQ < minSh then none else
    some { pool := { p with ra := maxA, rb := maxB, supply := s }, aIn := maxA, bIn := maxB,
           shares := s - MIN_LIQ }
  else
    if p.ra = 0 ∨ p.rb = 0 then none else
    let sh := min (maxA * p.supply / p.ra) (maxB * p.supply / p.rb)
    if sh = 0 ∨ sh < minSh then none else
    let aIn := ceilDiv (sh * p.ra) p.supply
    let bIn := ceilDiv (sh * p.rb) p.supply
    if U64_LIM ≤ p.ra + aIn ∨ U64_LIM ≤ p.rb + bIn ∨ U64_LIM ≤ p.supply + sh then none else
    some { pool := { p with ra := p.ra + aIn, rb := p.rb + bIn, supply := p.supply + sh },
           aIn := aIn, bIn := bIn, shares := sh }

structure RemoveResult where
  pool : Pool
  aOut : Nat
  bOut : Nat
deriving Repr

/-- Burn `sh` shares for the proportional amounts, rounded down. MIN_LIQ shares can never leave. -/
def removeLiq (p : Pool) (sh minA minB : Nat) : Option RemoveResult :=
  if sh = 0 ∨ p.supply < sh + MIN_LIQ then none else
  let aOut := sh * p.ra / p.supply
  let bOut := sh * p.rb / p.supply
  if aOut < minA ∨ bOut < minB ∨ (aOut = 0 ∧ bOut = 0) then none else
  some { pool := { p with ra := p.ra - aOut, rb := p.rb - bOut, supply := p.supply - sh },
         aOut := aOut, bOut := bOut }

theorem ceilDiv_ge (a b : Nat) (hb : 0 < b) : a ≤ ceilDiv a b * b := by
  unfold ceilDiv
  have := Nat.lt_div_mul_add (a := a + b - 1) hb
  omega

theorem ceilDiv_le_of (a b m : Nat) (hb : 0 < b) (h : a ≤ m * b) : ceilDiv a b ≤ m := by
  unfold ceilDiv
  rw [Nat.div_le_iff_le_mul_add_pred hb, Nat.mul_comm b m]
  omega

/-- A later deposit: tokens in match the pool's books, never exceed the caps, and never dilute
    existing shares (reserves per share do not fall, for each token). -/
theorem add_safe {p : Pool} {maxA maxB minSh : Nat} {r : AddResult}
    (hs : 0 < p.supply) (h : addLiq p maxA maxB minSh = some r) :
    r.pool.ra = p.ra + r.aIn ∧ r.pool.rb = p.rb + r.bIn ∧ r.pool.supply = p.supply + r.shares ∧
    r.aIn ≤ maxA ∧ r.bIn ≤ maxB ∧ minSh ≤ r.shares ∧
    p.ra * r.pool.supply ≤ r.pool.ra * p.supply ∧ p.rb * r.pool.supply ≤ r.pool.rb * p.supply := by
  unfold addLiq at h
  simp only [Nat.ne_of_gt hs, ite_false] at h
  split at h
  · contradiction
  · rename_i hr
    split at h
    · contradiction
    · rename_i hsh
      split at h
      · contradiction
      · simp only [Option.some.injEq] at h
        subst h
        refine ⟨rfl, rfl, rfl, ?_⟩
        dsimp only
        generalize hS : p.supply = S at *
        generalize hm : min (maxA * S / p.ra) (maxB * S / p.rb) = sh at *
        have hsa : sh ≤ maxA * S / p.ra := by rw [← hm]; exact Nat.min_le_left _ _
        have hsb : sh ≤ maxB * S / p.rb := by rw [← hm]; exact Nat.min_le_right _ _
        have hsa' : sh * p.ra ≤ maxA * S := (Nat.le_div_iff_mul_le (by omega)).mp hsa
        have hsb' : sh * p.rb ≤ maxB * S := (Nat.le_div_iff_mul_le (by omega)).mp hsb
        have ca := ceilDiv_ge (sh * p.ra) S hs
        have cb := ceilDiv_ge (sh * p.rb) S hs
        refine ⟨ceilDiv_le_of _ _ _ hs hsa', ceilDiv_le_of _ _ _ hs hsb', by omega, ?_, ?_⟩
        · rw [Nat.mul_add, Nat.add_mul, Nat.mul_comm p.ra sh]; omega
        · rw [Nat.mul_add, Nat.add_mul, Nat.mul_comm p.rb sh]; omega

/-- A withdrawal: tokens out match the books, never more than the proportional share, reserves
    stay positive, and the locked MIN_LIQ shares never leave. -/
theorem remove_safe {p : Pool} {sh minA minB : Nat} {r : RemoveResult}
    (h : removeLiq p sh minA minB = some r) :
    r.pool.ra + r.aOut = p.ra ∧ r.pool.rb + r.bOut = p.rb ∧ r.pool.supply + sh = p.supply ∧
    minA ≤ r.aOut ∧ minB ≤ r.bOut ∧ MIN_LIQ ≤ r.pool.supply ∧
    p.ra * r.pool.supply ≤ r.pool.ra * p.supply ∧ p.rb * r.pool.supply ≤ r.pool.rb * p.supply ∧
    (0 < p.ra → 0 < r.pool.ra) ∧ (0 < p.rb → 0 < r.pool.rb) := by
  unfold removeLiq at h
  simp only at h
  split at h
  · contradiction
  · rename_i hc
    split at h
    · contradiction
    · rename_i hc2
      simp only [Option.some.injEq] at h
      subst h
      dsimp only
      generalize hS : p.supply = S at *
      have hS0 : 0 < S := by omega
      have la : sh * p.ra / S * S ≤ sh * p.ra := Nat.div_mul_le_self _ _
      have lb : sh * p.rb / S * S ≤ sh * p.rb := Nat.div_mul_le_self _ _
      have hML : MIN_LIQ = 1000 := rfl
      have hshS : sh < S := by omega
      have la' : sh * p.ra / S ≤ p.ra := by
        apply Nat.div_le_of_le_mul; exact Nat.mul_le_mul_right p.ra (Nat.le_of_lt hshS)
      have lb' : sh * p.rb / S ≤ p.rb := by
        apply Nat.div_le_of_le_mul; exact Nat.mul_le_mul_right p.rb (Nat.le_of_lt hshS)
      refine ⟨by omega, by omega, by omega, by omega, by omega, by omega, ?_, ?_, ?_, ?_⟩
      · rw [Nat.mul_sub, Nat.sub_mul, Nat.mul_comm p.ra sh]; omega
      · rw [Nat.mul_sub, Nat.sub_mul, Nat.mul_comm p.rb sh]; omega
      · intro ha
        have : sh * p.ra / S < p.ra := by
          rw [Nat.div_lt_iff_lt_mul hS0, Nat.mul_comm p.ra S]
          exact Nat.mul_lt_mul_of_pos_right hshS ha
        omega
      · intro hb
        have : sh * p.rb / S < p.rb := by
          rw [Nat.div_lt_iff_lt_mul hS0, Nat.mul_comm p.rb S]
          exact Nat.mul_lt_mul_of_pos_right hshS hb
        omega

end Calm
