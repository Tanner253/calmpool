/-
  The whole program as a state machine: pool, active genome, pending genome, authority, timelock,
  and the post-quantum key chain that guards proposals.

  `step` is the model of the instruction dispatcher in `program/src/lib.rs`. Account checks,
  token transfers (CPIs), serialization and the staging of a signature over several transactions
  (`PqWrite`) live outside this model; see the docs page. Here a proposal carries its signature.

  Quantum-safe governance: besides the Ed25519 authority, a proposal needs a WOTS+ one-time
  signature (`Calm.Wots`, over SHA-256) under the key hash the pool holds, on a message that names
  this program, this pool, the next generation, the genome, the certificate hash and the next key.
  The next key then replaces the used one, so each key signs at most one accepted proposal.
-/
import Calm.Pool
import Calm.Wots

namespace Calm

structure Pending where
  genome : List Nat
  cert   : List Nat
  eta    : Nat
  /-- The next one-time key hash the proposal committed. -/
  next   : List Nat
  /-- The WOTS+ signature it carried, and the key hash it was checked against. -/
  sig    : List Nat
  key    : List Nat
deriving Repr, DecidableEq

structure State where
  pool       : Pool
  authority  : Nat
  timelock   : Nat
  genome     : List Nat
  cert       : List Nat
  generation : Nat
  pending    : Option Pending
  /-- This program's and this pool's addresses (32 bytes each): part of every signed message. -/
  programId  : List Nat
  poolId     : List Nat
  /-- The current one-time key hash ([] until `pqInit`), and how many keys have been used. -/
  pqKey      : List Nat
  pqUses     : Nat
deriving Repr

inductive Ix
  | swap (dir : Dir) (amtIn minOut : Nat)
  | addLiquidity (maxA maxB minShares : Nat)
  | removeLiquidity (shares minA minB : Nat)
  | propose (genome cert next sig : List Nat)
  | activate
  | cancel
  | pqInit (key : List Nat)

def zero32 : List Nat := List.replicate 32 0

/-- The message a proposal's one-time signature must sign (program: `wots::proposal_message`). -/
def pqMessage (s : State) (genome cert next : List Nat) : List Nat :=
  Wots.proposalMessage s.programId s.poolId (s.generation + 1) genome cert next

/-- One instruction, signed by `signer` (0 when the authority did not sign), at slot `now`. -/
def step (s : State) (signer now : Nat) : Ix → Option State
  | .swap dir amtIn minOut =>
    match decode s.genome with
    | none => none
    | some g => (swapCore g s.pool dir amtIn minOut now).map fun r => { s with pool := r.pool }
  | .addLiquidity a b m => (addLiq s.pool a b m).map fun r => { s with pool := r.pool }
  | .removeLiquidity sh a b => (removeLiq s.pool sh a b).map fun r => { s with pool := r.pool }
  | .propose genome cert next sig =>
    if signer = s.authority ∧ (decode genome).isSome ∧ cert.length = 32 ∧ next.length = 32 ∧ next ≠ zero32 ∧
        s.pqKey.length = 32 ∧ Wots.verify s.pqKey sig (pqMessage s genome cert next) = true then
      some { s with pending := some { genome := genome, cert := cert, eta := now + s.timelock, next := next, sig := sig, key := s.pqKey },
                    pqKey := next, pqUses := s.pqUses + 1 }
    else none
  | .activate =>
    match s.pending with
    | none => none
    | some p =>
      if signer = s.authority ∧ p.eta ≤ now then
        some { s with genome := p.genome, cert := p.cert, generation := s.generation + 1, pending := none }
      else none
  | .cancel =>
    if signer = s.authority ∧ s.pending.isSome then some { s with pending := none } else none
  | .pqInit key =>
    if signer = s.authority ∧ s.pqKey = [] ∧ key.length = 32 ∧ key ≠ zero32 then some { s with pqKey := key } else none

/-- Pool creation: a valid genome, a timelock of at least one slot, and a first deposit. No key yet. -/
def init (programId poolId : List Nat) (authority timelock : Nat) (genome cert : List Nat) (a b now : Nat) : Option State :=
  if (decode genome).isSome ∧ 0 < timelock ∧ cert.length = 32 then
    match addLiq { ra := 0, rb := 0, supply := 0, sig := { vol := 0, drift := 0, anchor := now } } a b 0 with
    | none => none
    | some r => some { pool := r.pool, authority := authority, timelock := timelock, genome := genome,
                       cert := cert, generation := 0, pending := none, programId := programId, poolId := poolId,
                       pqKey := [], pqUses := 0 }
  else none

/-! ### Governance: only the authority, only after the timelock -/

/-- The active genome changes only through `activate`, signed by the authority, at or after the
    pending genome's eta, and only to that pending genome, which decodes. -/
theorem genome_change_authorized {s s' : State} {signer now : Nat} {ix : Ix}
    (h : step s signer now ix = some s') (hne : s'.genome ≠ s.genome) :
    ix = .activate ∧ signer = s.authority ∧
    ∃ p, s.pending = some p ∧ p.eta ≤ now ∧ s'.genome = p.genome ∧ s'.cert = p.cert ∧ s'.generation = s.generation + 1 := by
  cases ix with
  | swap dir a m =>
    simp only [step] at h
    split at h
    · contradiction
    · simp only [Option.map_eq_some_iff] at h
      obtain ⟨r, _, hr⟩ := h; subst hr; exact absurd rfl hne
  | addLiquidity a b m =>
    simp only [step, Option.map_eq_some_iff] at h
    obtain ⟨r, _, hr⟩ := h; subst hr; exact absurd rfl hne
  | removeLiquidity sh a b =>
    simp only [step, Option.map_eq_some_iff] at h
    obtain ⟨r, _, hr⟩ := h; subst hr; exact absurd rfl hne
  | propose g c n sg =>
    simp only [step] at h
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact absurd rfl hne
    · contradiction
  | activate =>
    simp only [step] at h
    split at h
    · contradiction
    · rename_i p hp
      split at h
      · rename_i hc
        simp only [Option.some.injEq] at h; subst h
        exact ⟨rfl, hc.1, p, hp, hc.2, rfl, rfl, rfl⟩
      · contradiction
  | cancel =>
    simp only [step] at h
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact absurd rfl hne
    · contradiction
  | pqInit k =>
    simp only [step] at h
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact absurd rfl hne
    · contradiction

/-- A proposal is accepted only with the authority's signature and a valid one-time signature under
    the committed key; it is scheduled exactly one timelock ahead, and the committed key moves on to
    the next key the proposal named. -/
theorem propose_pq {s s' : State} {signer now : Nat} {g c n sg : List Nat}
    (h : step s signer now (.propose g c n sg) = some s') :
    signer = s.authority ∧ s.pqKey.length = 32 ∧ Wots.verify s.pqKey sg (pqMessage s g c n) = true ∧
    s'.pending = some { genome := g, cert := c, eta := now + s.timelock, next := n, sig := sg, key := s.pqKey } ∧
    s'.pqKey = n ∧ s'.pqUses = s.pqUses + 1 := by
  simp only [step] at h
  split at h
  · rename_i hc
    simp only [Option.some.injEq] at h; subst h
    exact ⟨hc.1, hc.2.2.2.2.2.1, hc.2.2.2.2.2.2, rfl, rfl, rfl⟩
  · contradiction

/-- A proposal is always scheduled exactly one timelock after the slot it was made. -/
theorem propose_eta {s s' : State} {signer now : Nat} {g c n sg : List Nat}
    (h : step s signer now (.propose g c n sg) = some s') :
    signer = s.authority ∧ ∃ p, s'.pending = some p ∧ p.genome = g ∧ p.cert = c ∧ p.eta = now + s.timelock := by
  obtain ⟨h1, _, _, h4, _, _⟩ := propose_pq h
  exact ⟨h1, _, h4, rfl, rfl, rfl⟩

/-- The committed key changes only by a proposal carrying a valid one-time signature under the old
    key (and then to the next key that proposal signed), or by `pqInit`, only while there is no key. -/
theorem pqKey_change {s s' : State} {signer now : Nat} {ix : Ix}
    (h : step s signer now ix = some s') (hne : s'.pqKey ≠ s.pqKey) :
    signer = s.authority ∧
    ((∃ g c sg, ix = .propose g c s'.pqKey sg ∧ Wots.verify s.pqKey sg (pqMessage s g c s'.pqKey) = true) ∨
     (s.pqKey = [] ∧ ix = .pqInit s'.pqKey)) := by
  cases ix with
  | swap dir a m =>
    simp only [step] at h
    split at h
    · contradiction
    · simp only [Option.map_eq_some_iff] at h
      obtain ⟨r, _, hr⟩ := h; subst hr; exact absurd rfl hne
  | addLiquidity a b m =>
    simp only [step, Option.map_eq_some_iff] at h
    obtain ⟨r, _, hr⟩ := h; subst hr; exact absurd rfl hne
  | removeLiquidity sh a b =>
    simp only [step, Option.map_eq_some_iff] at h
    obtain ⟨r, _, hr⟩ := h; subst hr; exact absurd rfl hne
  | propose g c n sg =>
    obtain ⟨h1, _, h3, _, h5, _⟩ := propose_pq h
    subst h5
    exact ⟨h1, Or.inl ⟨g, c, sg, rfl, h3⟩⟩
  | activate =>
    simp only [step] at h
    split at h
    · contradiction
    · split at h
      · simp only [Option.some.injEq] at h; subst h; exact absurd rfl hne
      · contradiction
  | cancel =>
    simp only [step] at h
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact absurd rfl hne
    · contradiction
  | pqInit k =>
    simp only [step] at h
    split at h
    · rename_i hc
      simp only [Option.some.injEq] at h; subst h
      exact ⟨hc.1, Or.inr ⟨hc.2.1, rfl⟩⟩
    · contradiction

/-- Once a key is set, `pqInit` can never run again: the chain of keys cannot be restarted with
    Ed25519 alone. -/
theorem pqInit_once {s : State} {signer now : Nat} {k : List Nat} (hk : s.pqKey ≠ []) :
    step s signer now (.pqInit k) = none := by
  simp only [step]
  split
  · rename_i hc; exact absurd hc.2.1 hk
  · rfl

/-- Without a key, no proposal is accepted. -/
theorem no_key_no_proposal {s : State} {signer now : Nat} {g c n sg : List Nat} (hk : s.pqKey = []) :
    step s signer now (.propose g c n sg) = none := by
  simp only [step]
  split
  · rename_i hc; rw [hk] at hc; exact absurd hc.2.2.2.2.2.1 (by simp)
  · rfl

/-- The count of used keys never goes down, and goes up exactly at each accepted proposal. -/
theorem pqUses_mono {s s' : State} {signer now : Nat} {ix : Ix}
    (h : step s signer now ix = some s') : s.pqUses ≤ s'.pqUses := by
  cases ix <;> simp only [step] at h
  case swap =>
    split at h
    · contradiction
    · simp only [Option.map_eq_some_iff] at h; obtain ⟨r, _, hr⟩ := h; subst hr; exact Nat.le_refl _
  case addLiquidity =>
    simp only [Option.map_eq_some_iff] at h; obtain ⟨r, _, hr⟩ := h; subst hr; exact Nat.le_refl _
  case removeLiquidity =>
    simp only [Option.map_eq_some_iff] at h; obtain ⟨r, _, hr⟩ := h; subst hr; exact Nat.le_refl _
  case propose =>
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact Nat.le_succ _
    · contradiction
  case activate =>
    split at h
    · contradiction
    · split at h
      · simp only [Option.some.injEq] at h; subst h; exact Nat.le_refl _
      · contradiction
  case cancel =>
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact Nat.le_refl _
    · contradiction
  case pqInit =>
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact Nat.le_refl _
    · contradiction

/-- Nothing can change the authority, the timelock, or the program and pool a signature names. -/
theorem authority_timelock_fixed {s s' : State} {signer now : Nat} {ix : Ix}
    (h : step s signer now ix = some s') :
    s'.authority = s.authority ∧ s'.timelock = s.timelock ∧ s'.programId = s.programId ∧ s'.poolId = s.poolId := by
  cases ix <;> simp only [step] at h
  case swap =>
    split at h
    · contradiction
    · simp only [Option.map_eq_some_iff] at h; obtain ⟨r, _, hr⟩ := h; subst hr; exact ⟨rfl, rfl, rfl, rfl⟩
  case addLiquidity =>
    simp only [Option.map_eq_some_iff] at h; obtain ⟨r, _, hr⟩ := h; subst hr; exact ⟨rfl, rfl, rfl, rfl⟩
  case removeLiquidity =>
    simp only [Option.map_eq_some_iff] at h; obtain ⟨r, _, hr⟩ := h; subst hr; exact ⟨rfl, rfl, rfl, rfl⟩
  case propose =>
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, rfl, rfl, rfl⟩
    · contradiction
  case activate =>
    split at h
    · contradiction
    · split at h
      · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, rfl, rfl, rfl⟩
      · contradiction
  case cancel =>
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, rfl, rfl, rfl⟩
    · contradiction
  case pqInit =>
    split at h
    · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, rfl, rfl, rfl⟩
    · contradiction

/-! ### Invariants over every reachable state -/

inductive Reachable : State → Prop
  | init {pid pl auth tl g c a b now s} : init pid pl auth tl g c a b now = some s → Reachable s
  | step {s s' signer now ix} : Reachable s → step s signer now ix = some s' → Reachable s'

/-- What holds in every state the program can ever reach. The last part: a pending genome carries a
    valid one-time signature, for the generation it would become, under the key it was checked against. -/
def Inv (s : State) : Prop :=
  (decode s.genome).isSome = true ∧ MIN_LIQ ≤ s.pool.supply ∧ 0 < s.pool.ra ∧ 0 < s.pool.rb ∧
  0 < s.timelock ∧ (∀ p, s.pending = some p → (decode p.genome).isSome = true) ∧
  (∀ p, s.pending = some p → Wots.verify p.key p.sig (pqMessage s p.genome p.cert p.next) = true)

theorem inv_init {pid pl : List Nat} {auth tl : Nat} {g c : List Nat} {a b now : Nat} {s : State}
    (h : init pid pl auth tl g c a b now = some s) : Inv s := by
  unfold init at h
  split at h
  · rename_i hc
    split at h
    · contradiction
    · rename_i r hr
      simp only [Option.some.injEq] at h; subst h
      unfold addLiq at hr
      rw [ite_eq_left rfl] at hr
      split at hr
      · contradiction
      · rename_i h0
        simp only at hr
        split at hr
        · contradiction
        · rename_i h1
          simp only [Option.some.injEq] at hr; subst hr
          simp only [Inv]
          have hML : MIN_LIQ = 1000 := rfl
          refine ⟨hc.1, by omega, by omega, by omega, hc.2.1, ?_, ?_⟩
          · intro p hp; simp at hp
          · intro p hp; simp at hp
  · contradiction

theorem inv_step {s s' : State} {signer now : Nat} {ix : Ix} (hi : Inv s)
    (h : step s signer now ix = some s') : Inv s' := by
  obtain ⟨hg, hS, hA, hB, hT, hP, hQ⟩ := hi
  have hML : MIN_LIQ = 1000 := rfl
  cases ix with
  | swap dir a m =>
    simp only [step] at h
    split at h
    · contradiction
    · rename_i g hgd
      simp only [Option.map_eq_some_iff] at h
      obtain ⟨r, hr, hs⟩ := h; subst hs
      have hv := decode_valid hgd
      obtain ⟨_, hsup, hin, hout, hpos, _⟩ := swap_safe hv hr
      simp only [Inv]
      refine ⟨hg, by omega, ?_, ?_, hT, hP, hQ⟩ <;> cases dir <;>
        simp only [inRes, outRes] at hin hout hpos <;> omega
  | addLiquidity a b m =>
    simp only [step, Option.map_eq_some_iff] at h
    obtain ⟨r, hr, hs⟩ := h; subst hs
    have := add_safe (by omega) hr
    simp only [Inv]
    refine ⟨hg, by omega, by omega, by omega, hT, hP, hQ⟩
  | removeLiquidity sh a b =>
    simp only [step, Option.map_eq_some_iff] at h
    obtain ⟨r, hr, hs⟩ := h; subst hs
    have := remove_safe hr
    exact ⟨hg, this.2.2.2.2.2.1, this.2.2.2.2.2.2.2.2.1 hA, this.2.2.2.2.2.2.2.2.2 hB, hT, hP, hQ⟩
  | propose g c n sg =>
    simp only [step] at h
    split at h
    · rename_i hc
      simp only [Option.some.injEq] at h; subst h
      refine ⟨hg, hS, hA, hB, hT, ?_, ?_⟩
      · intro p hp; simp only [Option.some.injEq] at hp; subst hp; exact hc.2.1
      · intro p hp; simp only [Option.some.injEq] at hp; subst hp; exact hc.2.2.2.2.2.2
    · contradiction
  | activate =>
    simp only [step] at h
    split at h
    · contradiction
    · rename_i p hp
      split at h
      · simp only [Option.some.injEq] at h; subst h
        exact ⟨hP p hp, hS, hA, hB, hT, by intro q hq; simp at hq, by intro q hq; simp at hq⟩
      · contradiction
  | cancel =>
    simp only [step] at h
    split at h
    · simp only [Option.some.injEq] at h; subst h
      exact ⟨hg, hS, hA, hB, hT, by intro q hq; simp at hq, by intro q hq; simp at hq⟩
    · contradiction
  | pqInit k =>
    simp only [step] at h
    split at h
    · simp only [Option.some.injEq] at h; subst h
      exact ⟨hg, hS, hA, hB, hT, hP, hQ⟩
    · contradiction

/-- In every reachable state: the active genome decodes inside the envelope, both reserves are
    positive, at least MIN_LIQ shares exist, any pending genome also decodes, and any pending genome
    carries a valid one-time signature. -/
theorem reachable_inv {s : State} (h : Reachable s) : Inv s := by
  induction h with
  | init hi => exact inv_init hi
  | step _ hs ih => exact inv_step ih hs

/-- Quantum-safe governance, end to end: in any reachable state, the active genome changes only to a
    genome that a valid WOTS+ one-time signature signed, for exactly the generation it becomes, in
    this program and this pool, under a key that was the pool's committed key when it was proposed
    (`propose_pq`), with the authority's signature and after the timelock. -/
theorem genome_change_pq {s s' : State} {signer now : Nat} {ix : Ix} (hr : Reachable s)
    (h : step s signer now ix = some s') (hne : s'.genome ≠ s.genome) :
    signer = s.authority ∧ ∃ p, s.pending = some p ∧ p.eta ≤ now ∧ s'.genome = p.genome ∧
      Wots.verify p.key p.sig (Wots.proposalMessage s.programId s.poolId s'.generation p.genome p.cert p.next) = true := by
  obtain ⟨_, hs, p, hp, heta, hg, _, hgen⟩ := genome_change_authorized h hne
  have hQ := (reachable_inv hr).2.2.2.2.2.2 p hp
  refine ⟨hs, p, hp, heta, hg, ?_⟩
  rw [hgen]; exact hQ

end Calm
