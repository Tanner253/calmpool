/-
  WOTS+ one-time signatures over SHA-256: the check a proposal must pass (see `Calm.Gov`).
  Mirrors `core/src/wots.rs`; the signer is `loop/lib/wots.mjs`.

    n = 32 bytes, w = 16, 64 message digits + 3 checksum digits = 67 chains.
    F(seed, i, j, x) = SHA-256("CALM-WOTS-F" ‖ seed ‖ i ‖ j ‖ x)
    K                = SHA-256("CALM-WOTS-PK" ‖ seed ‖ end_0 ‖ … ‖ end_66)
    m                = SHA-256("CALM-WOTS-MSG" ‖ seed ‖ message)
  A signature is seed ‖ s_0 ‖ … ‖ s_66 (2,176 bytes). It is valid for key K when running each s_i the
  rest of its chain and hashing the ends gives K.
-/
import Calm.Sha256

namespace Calm.Wots

def bytesOf (s : String) : List Nat := s.toUTF8.toList.map (·.toNat)

def SIG_LEN : Nat := 32 + 67 * 32

def F (seed : List Nat) (i j : Nat) (x : List Nat) : List Nat :=
  Sha256.hash (bytesOf "CALM-WOTS-F" ++ seed ++ [i, j] ++ x)

/-- `steps` chain steps from position `j`. -/
def chain (seed : List Nat) (i : Nat) : Nat → Nat → List Nat → List Nat
  | _, 0, x => x
  | j, n + 1, x => chain seed i (j + 1) n (F seed i j x)

def digits (seed msg : List Nat) : List Nat :=
  let m := Sha256.hash (bytesOf "CALM-WOTS-MSG" ++ seed ++ msg)
  let d := m.flatMap fun b => [b / 16, b % 16]
  let c := (d.map (15 - ·)).sum
  d ++ [c / 256 % 16, c / 16 % 16, c % 16]

def chunks32 (l : List Nat) : List (List Nat) :=
  (List.range ((l.length + 31) / 32)).map fun k => (l.drop (32 * k)).take 32

/-- The key a signature leads to for this message; `none` if it is the wrong length. -/
def recoverKey (sig msg : List Nat) : Option (List Nat) :=
  if sig.length = SIG_LEN then
    let seed := sig.take 32
    let d := digits seed msg
    let ends := ((List.range 67).zip (d.zip (chunks32 (sig.drop 32)))).map fun (i, di, x) => chain seed i di (15 - di) x
    some (Sha256.hash (bytesOf "CALM-WOTS-PK" ++ seed ++ ends.flatten))
  else none

/-- Is `sig` a signature of `msg` under the committed key `key`? -/
def verify (key sig msg : List Nat) : Bool := recoverKey sig msg == some key

def le32 (n : Nat) : List Nat := [n % 256, n / 256 % 256, n / 65536 % 256, n / 16777216 % 256]

/-- What a proposal signs: the new generation, its genome and certificate hash, and the next key. -/
def proposalMessage (programId pool : List Nat) (gen : Nat) (genome cert next : List Nat) : List Nat :=
  bytesOf "calm-pq-gov-v01" ++ programId ++ pool ++ le32 gen ++ genome ++ cert ++ next

end Calm.Wots
