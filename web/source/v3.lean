import Calm
open Calm

/-!
# Certificate for version 3 of the fee rule

Fee rule (hex): 45470101ac040000ce8201008d0000000f000000e3010000b900000025160000980200002516000059050000bd5f01000b00000055000000c30200001f010000ff0e0000d50000000c15000060000000

The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every
theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.
-/
namespace Certs.Mainnet.Gen0002

/-- The exact 80 bytes submitted on chain for version 3. -/
def rule : List Nat := [69, 71, 1, 1, 172, 4, 0, 0, 206, 130, 1, 0, 141, 0, 0, 0, 15, 0, 0, 0, 227, 1, 0, 0, 185, 0, 0, 0, 37, 22, 0, 0, 152, 2, 0, 0, 37, 22, 0, 0, 89, 5, 0, 0, 189, 95, 1, 0, 11, 0, 0, 0, 85, 0, 0, 0, 195, 2, 0, 0, 31, 1, 0, 0, 255, 14, 0, 0, 213, 0, 0, 0, 12, 21, 0, 0, 96, 0, 0, 0]

/-- The bytes decode, and the fee rule lies inside the allowed range. -/
theorem decodes : (decode rule).isSome = true := by decide

/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool
    receives exactly the input and pays exactly the output, and the fee stays inside
    [0.1196%, 9.9022%], itself inside the hard limits [0.0100%, 10.0000%]. -/
theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)

/-- Fee for calm market, no drift: 0.1196%. -/
theorem fee_calm : feeAt rule 0 (0) .aToB = 1196 := by decide

/-- Fee for volatility 200 bps: 0.5669%. -/
theorem fee_vol200 : feeAt rule 200 (0) .aToB = 5669 := by decide

/-- Fee for volatility 1,000 bps: 4.5882%. -/
theorem fee_vol1000 : feeAt rule 1000 (0) .aToB = 45882 := by decide

/-- Fee for volatility 5,000 bps: 9.0045%. -/
theorem fee_vol5000 : feeAt rule 5000 (0) .aToB = 90045 := by decide

/-- Fee for selling A while A has fallen 300 bps (with the move): 0.5837%. -/
theorem fee_with_move : feeAt rule 400 (-300) .aToB = 5837 := by decide

/-- Fee for buying A while A has fallen 300 bps (against the move): 0.5668%. -/
theorem fee_against_move : feeAt rule 400 (-300) .bToA = 5668 := by decide

end Certs.Mainnet.Gen0002

#print axioms Certs.Mainnet.Gen0002.safe
#print axioms Certs.Mainnet.Gen0002.monotone
#print axioms Certs.Mainnet.Gen0002.fee_with_move
