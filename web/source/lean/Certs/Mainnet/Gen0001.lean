import Calm
open Calm

/-!
# Certificate for version 2 of the fee rule

Fee rule (hex): 4547010d880300000d7f01007500000008000000dd010000970000003d1d0000f60100003d1d000054030000097f01001300000044000000b1020000ab000000d5060000bb000000931a000068010000

The SHA-256 of this file is recorded on chain next to the fee rule. `lake build` checks every
theorem below; `decide` makes the kernel evaluate the decoder on these exact bytes.
-/
namespace Certs.Mainnet.Gen0001

/-- The exact 80 bytes submitted on chain for version 2. -/
def rule : List Nat := [69, 71, 1, 13, 136, 3, 0, 0, 13, 127, 1, 0, 117, 0, 0, 0, 8, 0, 0, 0, 221, 1, 0, 0, 151, 0, 0, 0, 61, 29, 0, 0, 246, 1, 0, 0, 61, 29, 0, 0, 84, 3, 0, 0, 9, 127, 1, 0, 19, 0, 0, 0, 68, 0, 0, 0, 177, 2, 0, 0, 171, 0, 0, 0, 213, 6, 0, 0, 187, 0, 0, 0, 147, 26, 0, 0, 104, 1, 0, 0]

/-- The bytes decode, and the fee rule lies inside the allowed range. -/
theorem decodes : (decode rule).isSome = true := by decide

/-- Every swap under this fee rule: k = A·B never falls, no LP shares are minted, the pool
    receives exactly the input and pays exactly the output, and the fee stays inside
    [0.0904%, 9.8061%], itself inside the hard limits [0.0100%, 10.0000%]. -/
theorem safe : RuleSafe rule := ruleSafe_of_decode rule decodes

/-- The fee never falls as volatility rises, whatever the drift and direction. -/
theorem monotone : VolMonotone rule := volMonotone_of_check rule (by decide)

/-- Fee for calm market, no drift: 0.0904%. -/
theorem fee_calm : feeAt rule 0 (0) .aToB = 904 := by decide

/-- Fee for volatility 200 bps: 0.7485%. -/
theorem fee_vol200 : feeAt rule 200 (0) .aToB = 7485 := by decide

/-- Fee for volatility 1,000 bps: 9.8057%. -/
theorem fee_vol1000 : feeAt rule 1000 (0) .aToB = 98057 := by decide

/-- Fee for volatility 5,000 bps: 9.8057%. -/
theorem fee_vol5000 : feeAt rule 5000 (0) .aToB = 98057 := by decide

/-- Fee for selling A while A has fallen 300 bps (with the move): 0.7596%. -/
theorem fee_with_move : feeAt rule 400 (-300) .aToB = 7596 := by decide

/-- Fee for buying A while A has fallen 300 bps (against the move): 0.7471%. -/
theorem fee_against_move : feeAt rule 400 (-300) .bToA = 7471 := by decide

end Certs.Mainnet.Gen0001

#print axioms Certs.Mainnet.Gen0001.safe
#print axioms Certs.Mainnet.Gen0001.monotone
#print axioms Certs.Mainnet.Gen0001.fee_with_move
