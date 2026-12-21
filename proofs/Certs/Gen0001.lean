import Calm
open Calm

/-!
# Certificate for version 2 of the fee rule

Fee rule (hex): 45470109fc010000a0860100e10100003a00000012020000d3000000e30f0000b9010000912c0000db0f00003735010001000000cd00000021000000d7020000f80000008d010000fc0d0000f4010000

The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every
theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.
-/
namespace Certs.Gen0001

/-- The exact 80 bytes submitted on chain for version 2. -/
def rule : List Nat := [69, 71, 1, 9, 252, 1, 0, 0, 160, 134, 1, 0, 225, 1, 0, 0, 58, 0, 0, 0, 18, 2, 0, 0, 211, 0, 0, 0, 227, 15, 0, 0, 185, 1, 0, 0, 145, 44, 0, 0, 219, 15, 0, 0, 55, 53, 1, 0, 1, 0, 0, 0, 205, 0, 0, 0, 33, 0, 0, 0, 215, 2, 0, 0, 248, 0, 0, 0, 141, 1, 0, 0, 252, 13, 0, 0, 244, 1, 0, 0]

/-- The bytes decode, and the fee rule lies inside the allowed range. -/
theorem decodes : (decode rule).isSome = true := by decide

/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool
    receives exactly the input and pays exactly the output, and the fee stays inside
    [0.0508%, 10.0000%], itself inside the hard limits [0.0100%, 10.0000%]. -/
theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)

/-- Fee for calm market, no drift: 0.0530%. -/
theorem fee_calm : feeAt rule 0 (0) .aToB = 530 := by decide

/-- Fee for volatility 200 bps: 0.3812%. -/
theorem fee_vol200 : feeAt rule 200 (0) .aToB = 3812 := by decide

/-- Fee for volatility 1,000 bps: 2.1876%. -/
theorem fee_vol1000 : feeAt rule 1000 (0) .aToB = 21876 := by decide

/-- Fee for volatility 5,000 bps: 7.9159%. -/
theorem fee_vol5000 : feeAt rule 5000 (0) .aToB = 79159 := by decide

/-- Fee for selling A while A has fallen 300 bps (with the move): 1.0498%. -/
theorem fee_with_move : feeAt rule 400 (-300) .aToB = 10498 := by decide

/-- Fee for buying A while A has fallen 300 bps (against the move): 1.0065%. -/
theorem fee_against_move : feeAt rule 400 (-300) .bToA = 10065 := by decide

end Certs.Gen0001

#print axioms Certs.Gen0001.safe
#print axioms Certs.Gen0001.monotone
#print axioms Certs.Gen0001.fee_with_move
