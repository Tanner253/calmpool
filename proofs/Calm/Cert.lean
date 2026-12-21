/-
  Per-generation certificates.

  The general theorems (Fee, Pool, Gov) hold for every genome the program accepts. A certificate
  pins them to one exact byte string: the kernel evaluates the decoder on those bytes (`decide`),
  and the general theorems then apply to the genome it returns. A certificate also checks claims
  that hold only for some genomes, such as a fee that never falls as volatility rises.
-/
import Calm.Gov

namespace Calm

/-- Everything the protocol guarantees about one exact genome. -/
def GenomeSafe (b : List Nat) : Prop :=
  ∃ g, decode b = some g ∧ MIN_FEE ≤ g.feeMin ∧ g.feeMin ≤ g.feeMax ∧ g.feeMax ≤ MAX_FEE ∧
    ∀ (p : Pool) (dir : Dir) (amtIn minOut now : Nat) (r : SwapResult),
      swapCore g p dir amtIn minOut now = some r →
        p.ra * p.rb ≤ r.pool.ra * r.pool.rb ∧ r.pool.supply = p.supply ∧
        inRes r.pool dir = inRes p dir + amtIn ∧ outRes r.pool dir + r.out = outRes p dir ∧
        g.feeMin ≤ r.fee ∧ r.fee ≤ g.feeMax ∧ amtIn * r.fee ≤ r.feeAmt * FEE_DEN

/-- Bytes that decode carry every swap guarantee: the bridge a certificate uses to apply the
    general theorems to one exact genome. -/
theorem genomeSafe_of_decode (b : List Nat) (h : (decode b).isSome = true) : GenomeSafe b := by
  cases hd : decode b with
  | none => rw [hd] at h; contradiction
  | some g =>
    have hv := decode_valid hd
    have hb := valid_bounds hv
    refine ⟨g, hd, hb.2.1, hb.2.2.1, hb.2.2.2.1, ?_⟩
    intro p dir amtIn minOut now r hr
    obtain ⟨hk, hs, hi, ho, _, _, h1, h2, _, hf, _⟩ := swap_safe hv hr
    exact ⟨hk, hs, hi, ho, h1, h2, hf⟩

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
def VolMonotone (b : List Nat) : Prop :=
  ∃ g, decode b = some g ∧
    ∀ (v1 v2 : Nat) (drift : Int) (dir : Dir), v1 ≤ v2 → feeOf g v1 drift dir ≤ feeOf g v2 drift dir

def volMonoCheck (b : List Nat) : Bool :=
  match decode b with
  | some g => ysMono g.vol
  | none => false

/-- If the computable check passes on the bytes, the fee never falls as volatility rises. -/
theorem volMonotone_of_check (b : List Nat) (h : volMonoCheck b = true) : VolMonotone b := by
  unfold volMonoCheck at h
  split at h
  · rename_i g hd
    exact ⟨g, hd, fun v1 v2 d dir hle => fee_mono_vol (decode_valid hd) h hle d dir⟩
  · contradiction

/-- The fee this genome charges for a given state, for stating sample values. -/
def feeAt (b : List Nat) (vol : Nat) (drift : Int) (dir : Dir) : Nat :=
  match decode b with
  | some g => feeOf g vol drift dir
  | none => 0


/-- The names a certificate uses: a fee rule is safe (`RuleSafe`) exactly when `GenomeSafe` holds. -/
abbrev RuleSafe (b : List Nat) : Prop := GenomeSafe b

theorem ruleSafe_of_decode (b : List Nat) (h : (decode b).isSome = true) : RuleSafe b :=
  genomeSafe_of_decode b h

end Calm
