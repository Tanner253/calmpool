import Calm
open Calm

/-!
# Certificate for version 1 of the fee rule

Fee rule (hex): 4547010b31040000a08601006f010000300000007b0200007b000000c60a0000aa0100003e2e0000dc060000a086010002000000820000002100000060010000ad000000690300001b09000038030000

The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every
theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.
-/
namespace Certs.Gen0000

/-- The exact 80 bytes submitted on chain for version 1. -/
def rule : List Nat := [69, 71, 1, 11, 49, 4, 0, 0, 160, 134, 1, 0, 111, 1, 0, 0, 48, 0, 0, 0, 123, 2, 0, 0, 123, 0, 0, 0, 198, 10, 0, 0, 170, 1, 0, 0, 62, 46, 0, 0, 220, 6, 0, 0, 160, 134, 1, 0, 2, 0, 0, 0, 130, 0, 0, 0, 33, 0, 0, 0, 96, 1, 0, 0, 173, 0, 0, 0, 105, 3, 0, 0, 27, 9, 0, 0, 56, 3, 0, 0]

/-- The bytes decode, and the fee rule lies inside the allowed range. -/
theorem decodes : (decode rule).isSome = true := by decide

/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool
    receives exactly the input and pays exactly the output, and the fee stays inside
    [0.1073%, 10.0000%], itself inside the hard limits [0.0100%, 10.0000%]. -/
theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)

/-- Fee for calm market, no drift: 0.1073%. -/
theorem fee_calm : feeAt rule 0 (0) .aToB = 1073 := by decide

/-- Fee for volatility 200 bps: 0.5065%. -/
theorem fee_vol200 : feeAt rule 200 (0) .aToB = 5065 := by decide

/-- Fee for volatility 1,000 bps: 4.9886%. -/
theorem fee_vol1000 : feeAt rule 1000 (0) .aToB = 49886 := by decide

/-- Fee for volatility 5,000 bps: 10.0000%. -/
theorem fee_vol5000 : feeAt rule 5000 (0) .aToB = 100000 := by decide

/-- Fee for selling A while A has fallen 300 bps (with the move): 1.1929%. -/
theorem fee_with_move : feeAt rule 400 (-300) .aToB = 11929 := by decide

/-- Fee for buying A while A has fallen 300 bps (against the move): 1.0963%. -/
theorem fee_against_move : feeAt rule 400 (-300) .bToA = 10963 := by decide

end Certs.Gen0000

#print axioms Certs.Gen0000.safe
#print axioms Certs.Gen0000.monotone
#print axioms Certs.Gen0000.fee_with_move
