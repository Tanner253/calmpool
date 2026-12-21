/-
  The axioms behind every main theorem. `lake build` prints these; the expected answer is a
  subset of [propext, Classical.choice, Quot.sound], Lean's standard axioms. No `sorryAx`,
  and no `Lean.ofReduceBool` (which `native_decide` would add).
-/
import Calm.Cert
import Calm.Pools
import Calm.FeeU64

#print axioms Calm.fee_bounds
#print axioms Calm.fee_mono_vol
#print axioms Calm.with_move_pays_more
#print axioms Calm.swap_safe
#print axioms Calm.add_safe
#print axioms Calm.remove_safe
#print axioms Calm.genome_change_authorized
#print axioms Calm.propose_eta
#print axioms Calm.authority_timelock_fixed
#print axioms Calm.reachable_inv
#print axioms Calm.propose_pq
#print axioms Calm.pqKey_change
#print axioms Calm.pqInit_once
#print axioms Calm.no_key_no_proposal
#print axioms Calm.pqUses_mono
#print axioms Calm.genome_change_pq
#print axioms Calm.pools_isolated
#print axioms Calm.open_isolated
#print axioms Calm.pools_inv
#print axioms Calm.pools_genome_change
#print axioms Calm.genomeSafe_of_decode
#print axioms Calm.volMonotone_of_check
#print axioms Calm.feeOfU64_eq
#print axioms Calm.acceptU64_eq
