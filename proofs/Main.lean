/-
  eidosref: the Lean model as an executable, for differential testing against the Rust core.

  Reads one command per line on stdin and writes one result per line on stdout. Every function it
  calls is the same definition the theorems are about; nothing is reimplemented here.

    D hex                                          decode
    F hex vol drift dir                            fee (dir: 0 = A→B, 1 = B→A)
    Y hl vol drift anchor now                      signal decay
    S hex ra rb supply vol drift anchor dir in minOut now      swap
    A ra rb supply maxA maxB minShares             add liquidity
    R ra rb supply shares minA minB                remove liquidity
    Q n                                            integer square root
    P auth signer now timelock genomeHex certHex nextHex keyHex sigHex   propose (keyHex - : no key;
                                                   program 0x11…, pool 0x22…, generation 7)
    K sigHex msgHex                                WOTS+ key recovered from a signature (or none)
    T auth signer now eta                          activate (eta = -1: nothing pending)
    C auth signer pending                          cancel (pending: 0 or 1)
    !                                              flush stdout (no output)
-/
import Calm

open Calm

def hexVal (c : Char) : Nat :=
  if '0' ≤ c ∧ c ≤ '9' then c.toNat - '0'.toNat
  else if 'a' ≤ c ∧ c ≤ 'f' then c.toNat - 'a'.toNat + 10
  else if 'A' ≤ c ∧ c ≤ 'F' then c.toNat - 'A'.toNat + 10
  else 0

def parseHex (s : String) : List Nat :=
  let cs := s.toList
  let rec go : List Char → List Nat
    | a :: b :: rest => (hexVal a * 16 + hexVal b) :: go rest
    | _ => []
  if s == "-" then [] else go cs

def nat! (s : String) : Nat := s.toNat?.getD 0
def int! (s : String) : Int := s.toInt?.getD 0
def dir! (s : String) : Dir := if s == "1" then .bToA else .aToB

def showPts (l : List Point) : String := " ".intercalate (l.map fun p => s!"{p.x} {p.y}")

def emptyPool : Pool := { ra := 1, rb := 1, supply := 1000, sig := { vol := 0, drift := 0, anchor := 0 } }

def govState (auth tl : Nat) (pending : Option Pending) (key : List Nat := []) : State :=
  { pool := emptyPool, authority := auth, timelock := tl, genome := [], cert := [], generation := 7,
    pending := pending, programId := List.replicate 32 0x11, poolId := List.replicate 32 0x22, pqKey := key, pqUses := 0 }

def toHex (l : List Nat) : String :=
  String.join (l.map fun b => String.ofList [Nat.digitChar (b / 16), Nat.digitChar (b % 16)])

def run (line : String) : String :=
  match (line.trimAscii.toString.splitOn " ").filter (· ≠ "") with
  | ["D", h] =>
    match decode (parseHex h) with
    | none => "none"
    | some g => s!"some {g.rebate} {g.feeMin} {g.feeMax} {g.halfLife} {showPts g.vol} {showPts g.drift}"
  | ["F", h, v, d, dir] =>
    match decode (parseHex h) with
    | none => "none"
    | some g => toString (feeOf g (nat! v) (int! d) (dir! dir))
  | ["Y", hl, v, d, a, now] =>
    let s := decay (nat! hl) { vol := nat! v, drift := int! d, anchor := nat! a } (nat! now)
    s!"{s.vol} {s.drift} {s.anchor}"
  | ["S", h, ra, rb, sup, v, d, a, dir, amt, mo, now] =>
    match decode (parseHex h) with
    | none => "none"
    | some g =>
      let p : Pool := { ra := nat! ra, rb := nat! rb, supply := nat! sup,
                        sig := { vol := nat! v, drift := int! d, anchor := nat! a } }
      match swapCore g p (dir! dir) (nat! amt) (nat! mo) (nat! now) with
      | none => "none"
      | some r => s!"{r.pool.ra} {r.pool.rb} {r.pool.supply} {r.pool.sig.vol} {r.pool.sig.drift} {r.pool.sig.anchor} {r.out} {r.feeAmt} {r.fee}"
  | ["A", ra, rb, sup, ma, mb, ms] =>
    let p : Pool := { ra := nat! ra, rb := nat! rb, supply := nat! sup, sig := emptyPool.sig }
    match addLiq p (nat! ma) (nat! mb) (nat! ms) with
    | none => "none"
    | some r => s!"{r.pool.ra} {r.pool.rb} {r.pool.supply} {r.aIn} {r.bIn} {r.shares}"
  | ["R", ra, rb, sup, sh, ma, mb] =>
    let p : Pool := { ra := nat! ra, rb := nat! rb, supply := nat! sup, sig := emptyPool.sig }
    match removeLiq p (nat! sh) (nat! ma) (nat! mb) with
    | none => "none"
    | some r => s!"{r.pool.ra} {r.pool.rb} {r.pool.supply} {r.aOut} {r.bOut}"
  | ["Q", n] => toString (Nat.sqrt (nat! n))
  | ["P", auth, signer, now, tl, gh, ch, nh, kh, sh] =>
    match step (govState (nat! auth) (nat! tl) none (parseHex kh)) (nat! signer) (nat! now) (.propose (parseHex gh) (parseHex ch) (parseHex nh) (parseHex sh)) with
    | none => "none"
    | some s => match s.pending with
      | some p => s!"pending {p.eta} {toHex s.pqKey} {s.pqUses}"
      | none => "none"
  | ["K", sh, mh] =>
    match Wots.recoverKey (parseHex sh) (parseHex mh) with
    | none => "none"
    | some k => toHex k
  | ["T", auth, signer, now, eta] =>
    let pend : Option Pending := if eta == "-1" then none else some { genome := [1], cert := [2], eta := nat! eta, next := [], sig := [], key := [] }
    match step (govState (nat! auth) 1 pend) (nat! signer) (nat! now) .activate with
    | none => "none"
    | some s => s!"ok {s.generation}"
  | ["C", auth, signer, pend] =>
    let p : Option Pending := if pend == "1" then some { genome := [1], cert := [2], eta := 5, next := [], sig := [], key := [] } else none
    match step (govState (nat! auth) 1 p) (nat! signer) 0 .cancel with
    | none => "none"
    | some _ => "ok"
  | _ => "error"

partial def loop (stdin : IO.FS.Stream) (stdout : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then return
  if line.trimAscii.toString == "!" then
    stdout.flush
  else
    stdout.putStrLn (run line)
  loop stdin stdout

def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  loop stdin stdout
  stdout.flush
