/-
  Many pools, one program. The program keeps each pool in its own account, at an address derived
  from its two mints, with its own vaults (addresses derived from the pool's), its own genome,
  pending genome, authority, timelock and one-time key account. Every instruction names one pool and
  the program checks that every other account it touches belongs to that pool (`program/src/lib.rs`:
  `load_pool`, the vault and LP-mint address checks, `load_pq`; the adversarial tests try the swaps).

  Here the program's state is a map from a pool's address to that pool's `State`, and one instruction
  is `step` (Calm.Gov) on the pool it names. The theorems: an instruction on one pool leaves every
  other pool exactly as it was (its reserves, so its vaults; its genome; its pending genome; its
  key chain), and in every reachable state every pool satisfies `Inv` on its own.
-/
import Calm.Gov

namespace Calm

/-- The program's pools, by address (32 bytes). `none`: no pool at that address. -/
abbrev Pools := List Nat → Option State

/-- `w` with the pool at `id` replaced. -/
def Pools.set (w : Pools) (id : List Nat) (v : Option State) : Pools := fun k => if k = id then v else w k
@[simp] theorem Pools.set_self (w : Pools) (id : List Nat) (v : Option State) : w.set id v id = v := by simp [Pools.set]
theorem Pools.set_ne (w : Pools) {id k : List Nat} (v : Option State) (h : k ≠ id) : w.set id v k = w k := by simp [Pools.set, h]

/-- One instruction on the pool at `id`, signed by `signer`, at slot `now`. -/
def poolsStep (w : Pools) (id : List Nat) (signer now : Nat) (ix : Ix) : Option Pools :=
  match w id with
  | none => none
  | some s => (step s signer now ix).map fun s' => w.set id (some s')

/-- Opening a pool: only at an address where there is none, and the pool's own address is the one
    its signatures name (`State.poolId`). -/
def poolsOpen (w : Pools) (programId id : List Nat) (authority timelock : Nat) (genome cert : List Nat) (a b now : Nat) : Option Pools :=
  match w id with
  | some _ => none
  | none => (init programId id authority timelock genome cert a b now).map fun s => w.set id (some s)

/-- Isolation: an instruction on the pool at `id` changes no other pool. -/
theorem pools_isolated {w w' : Pools} {id : List Nat} {signer now : Nat} {ix : Ix}
    (h : poolsStep w id signer now ix = some w') : ∀ other, other ≠ id → w' other = w other := by
  intro other hne
  unfold poolsStep at h
  split at h
  · contradiction
  · simp only [Option.map_eq_some_iff] at h
    obtain ⟨s', _, hw⟩ := h
    subst hw
    exact Pools.set_ne _ _ hne

/-- Opening a pool changes no other pool, and never replaces an existing one. -/
theorem open_isolated {w w' : Pools} {pid id : List Nat} {auth tl : Nat} {g c : List Nat} {a b now : Nat}
    (h : poolsOpen w pid id auth tl g c a b now = some w') :
    w id = none ∧ ∀ other, other ≠ id → w' other = w other := by
  unfold poolsOpen at h
  split at h
  · contradiction
  · rename_i hn
    simp only [Option.map_eq_some_iff] at h
    obtain ⟨s, _, hw⟩ := h
    subst hw
    exact ⟨hn, fun other hne => Pools.set_ne _ _ hne⟩

/-- What another pool can't touch, spelled out: after any instruction on `id`, every other pool has
    the same reserves and share supply (so the same vault balances the program accounts for), the
    same genome and certificate, the same pending genome, the same authority, and the same key chain. -/
theorem pools_untouched {w w' : Pools} {id other : List Nat} {signer now : Nat} {ix : Ix} {s : State}
    (h : poolsStep w id signer now ix = some w') (hne : other ≠ id) (hs : w other = some s) :
    w' other = some s := by
  rw [pools_isolated h other hne]; exact hs

/-- Every pool state the program can reach, starting from no pools. -/
inductive PoolsReachable : Pools → Prop
  | empty : PoolsReachable (fun _ => none)
  | open {w w' pid id auth tl g c a b now} : PoolsReachable w → poolsOpen w pid id auth tl g c a b now = some w' → PoolsReachable w'
  | step {w w' id signer now ix} : PoolsReachable w → poolsStep w id signer now ix = some w' → PoolsReachable w'

/-- In every reachable state, each pool is reachable on its own (as if it were the only pool),
    and it carries its own address in the messages its one-time keys sign. -/
theorem pools_each_reachable {w : Pools} (h : PoolsReachable w) :
    ∀ id s, w id = some s → Reachable s ∧ s.poolId = id := by
  induction h with
  | empty => intro id s hs; simp at hs
  | @«open» w w' pid id auth tl g c a b now _ ho ih =>
    intro id' s hs
    unfold poolsOpen at ho
    split at ho
    · contradiction
    · simp only [Option.map_eq_some_iff] at ho
      obtain ⟨s0, hi, hw⟩ := ho
      subst hw
      by_cases he : id' = id
      · subst he
        simp only [Pools.set_self, Option.some.injEq] at hs
        subst hs
        refine ⟨Reachable.init hi, ?_⟩
        unfold init at hi
        split at hi
        · split at hi
          · contradiction
          · simp only [Option.some.injEq] at hi; subst hi; rfl
        · contradiction
      · rw [Pools.set_ne _ _ he] at hs
        exact ih id' s hs
  | @step w w' id signer now ix _ hs ih =>
    intro id' s' hs'
    unfold poolsStep at hs
    split at hs
    · contradiction
    · rename_i s hw
      simp only [Option.map_eq_some_iff] at hs
      obtain ⟨s1, hst, hw'⟩ := hs
      subst hw'
      by_cases he : id' = id
      · subst he
        simp only [Pools.set_self, Option.some.injEq] at hs'
        subst hs'
        obtain ⟨hr, hid⟩ := ih id' s hw
        exact ⟨Reachable.step hr hst, (authority_timelock_fixed hst).2.2.2.trans hid⟩
      · rw [Pools.set_ne _ _ he] at hs'
        exact ih id' s' hs'

/-- So every theorem about one pool holds for each pool of many: in every reachable state, every
    pool satisfies `Inv` (its genome decodes, its reserves are positive, at least MIN_LIQ shares,
    any pending genome decodes and carries a valid one-time signature naming this very pool). -/
theorem pools_inv {w : Pools} (h : PoolsReachable w) : ∀ id s, w id = some s → Inv s ∧ s.poolId = id := by
  intro id s hs
  obtain ⟨hr, hid⟩ := pools_each_reachable h id s hs
  exact ⟨reachable_inv hr, hid⟩

/-- A genome change in one pool, in a reachable state, needs that pool's own authority, that pool's
    timelock, and a one-time signature whose message names that pool. -/
theorem pools_genome_change {w w' : Pools} {id : List Nat} {signer now : Nat} {ix : Ix} {s s' : State}
    (hr : PoolsReachable w) (h : poolsStep w id signer now ix = some w')
    (hs : w id = some s) (hs' : w' id = some s') (hne : s'.genome ≠ s.genome) :
    signer = s.authority ∧ ∃ p, s.pending = some p ∧ p.eta ≤ now ∧ s'.genome = p.genome ∧
      Wots.verify p.key p.sig (Wots.proposalMessage s.programId id s'.generation p.genome p.cert p.next) = true := by
  obtain ⟨hreach, hid⟩ := pools_each_reachable hr id s hs
  unfold poolsStep at h
  rw [hs] at h
  simp only [Option.map_eq_some_iff] at h
  obtain ⟨s1, hst, hw⟩ := h
  subst hw
  simp only [Pools.set_self, Option.some.injEq] at hs'
  subst hs'
  have := genome_change_pq hreach hst hne
  rw [hid] at this
  exact this

end Calm
