import Calm
open Calm

/-!
# Certificate for version 4 of the fee rule

Fee rule (hex): 4547010838020000a08601007f000000060000008d0200007b00000029260000460200002926000039060000a08601000900000071000000990200007f000000400d0000c0000000321e00008f020000

The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every
theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.
-/
namespace Certs.Mainnet.Gen0003

/-- The exact 80 bytes submitted on chain for version 4. -/
def rule : List Nat := [69, 71, 1, 8, 56, 2, 0, 0, 160, 134, 1, 0, 127, 0, 0, 0, 6, 0, 0, 0, 141, 2, 0, 0, 123, 0, 0, 0, 41, 38, 0, 0, 70, 2, 0, 0, 41, 38, 0, 0, 57, 6, 0, 0, 160, 134, 1, 0, 9, 0, 0, 0, 113, 0, 0, 0, 153, 2, 0, 0, 127, 0, 0, 0, 64, 13, 0, 0, 192, 0, 0, 0, 50, 30, 0, 0, 143, 2, 0, 0]

/-- The bytes decode, and the fee rule lies inside the allowed range. -/
theorem decodes : (decode rule).isSome = true := by decide

/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool
    receives exactly the input and pays exactly the output, and the fee stays inside
    [0.0568%, 10.0000%], itself inside the hard limits [0.0100%, 10.0000%]. -/
theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)

/-- Fee for calm market, no drift: 0.0653%. -/
theorem fee_calm : feeAt rule 0 (0) .aToB = 653 := by decide

/-- Fee for volatility 200 bps: 0.9769%. -/
theorem fee_vol200 : feeAt rule 200 (0) .aToB = 9769 := by decide

/-- Fee for volatility 1,000 bps: 4.7075%. -/
theorem fee_vol1000 : feeAt rule 1000 (0) .aToB = 47075 := by decide

/-- Fee for volatility 5,000 bps: 10.0000%. -/
theorem fee_vol5000 : feeAt rule 5000 (0) .aToB = 100000 := by decide

/-- Fee for selling A while A has fallen 300 bps (with the move): 0.9888%. -/
theorem fee_with_move : feeAt rule 400 (-300) .aToB = 9888 := by decide

/-- Fee for buying A while A has fallen 300 bps (against the move): 0.9760%. -/
theorem fee_against_move : feeAt rule 400 (-300) .bToA = 9760 := by decide

end Certs.Mainnet.Gen0003

#print axioms Certs.Mainnet.Gen0003.safe
#print axioms Certs.Mainnet.Gen0003.monotone
#print axioms Certs.Mainnet.Gen0003.fee_with_move
