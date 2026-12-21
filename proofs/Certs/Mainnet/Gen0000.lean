import Calm
open Calm

/-!
# Certificate for version 1 of the fee rule

Fee rule (hex): 4547013b4c040000a0860100bc00000011000000bc01000023010000501a0000f1010000621b000054030000a08601000c00000063000000ae02000095000000e704000013010000db140000b3000000

The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every
theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.
-/
namespace Certs.Mainnet.Gen0000

/-- The exact 80 bytes submitted on chain for version 1. -/
def rule : List Nat := [69, 71, 1, 59, 76, 4, 0, 0, 160, 134, 1, 0, 188, 0, 0, 0, 17, 0, 0, 0, 188, 1, 0, 0, 35, 1, 0, 0, 80, 26, 0, 0, 241, 1, 0, 0, 98, 27, 0, 0, 84, 3, 0, 0, 160, 134, 1, 0, 12, 0, 0, 0, 99, 0, 0, 0, 174, 2, 0, 0, 149, 0, 0, 0, 231, 4, 0, 0, 19, 1, 0, 0, 219, 20, 0, 0, 179, 0, 0, 0]

/-- The bytes decode, and the fee rule lies inside the allowed range. -/
theorem decodes : (decode rule).isSome = true := by decide

/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool
    receives exactly the input and pays exactly the output, and the fee stays inside
    [0.1100%, 10.0000%], itself inside the hard limits [0.0100%, 10.0000%]. -/
theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)

/-- Fee for calm market, no drift: 0.1100%. -/
theorem fee_calm : feeAt rule 0 (0) .aToB = 1100 := by decide

/-- Fee for volatility 200 bps: 0.4646%. -/
theorem fee_vol200 : feeAt rule 200 (0) .aToB = 4646 := by decide

/-- Fee for volatility 1,000 bps: 10.0000%. -/
theorem fee_vol1000 : feeAt rule 1000 (0) .aToB = 100000 := by decide

/-- Fee for volatility 5,000 bps: 10.0000%. -/
theorem fee_vol5000 : feeAt rule 5000 (0) .aToB = 100000 := by decide

/-- Fee for selling A while A has fallen 300 bps (with the move): 0.7000%. -/
theorem fee_with_move : feeAt rule 400 (-300) .aToB = 7000 := by decide

/-- Fee for buying A while A has fallen 300 bps (against the move): 0.6810%. -/
theorem fee_against_move : feeAt rule 400 (-300) .bToA = 6810 := by decide

end Certs.Mainnet.Gen0000

#print axioms Certs.Mainnet.Gen0000.safe
#print axioms Certs.Mainnet.Gen0000.monotone
#print axioms Certs.Mainnet.Gen0000.fee_with_move
