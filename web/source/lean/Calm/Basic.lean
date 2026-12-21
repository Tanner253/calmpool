/-
  Calm genome: the byte format, its decoder and the protocol envelope.

  A genome is 80 bytes. Every multi-byte field is a little-endian u32.

    off  len  field
      0    2  magic "EG" (0x45 0x47)
      2    1  version (1)
      3    1  rebate percent, 0..100
      4    4  feeMin, parts per million
      8    4  feeMax, parts per million
     12    4  halfLife, slots
     16   32  volatility curve: 4 points (x: bps of signal, y: ppm of fee)
     48   32  drift curve: 4 points (x: bps of signal, y: ppm of fee)

  The Rust interpreter in `core/src/genome.rs` implements the same decoder and is tied to this
  file by differential tests (`difftest/`).
-/
namespace Calm

/-- Fees are parts per million. -/
def FEE_DEN : Nat := 1000000
/-- The protocol envelope: every genome's fee lives in [MIN_FEE, MAX_FEE]. -/
def MIN_FEE : Nat := 100
def MAX_FEE : Nat := 100000
/-- Signals (volatility, drift) are measured in basis points and capped here. -/
def SIG_CAP : Nat := 1000000
/-- One swap adds at most this much (bps) to a signal. -/
def IMPACT_CAP : Nat := 20000
def HL_MIN : Nat := 10
def HL_MAX : Nat := 216000
/-- LP shares locked forever at the first deposit. -/
def MIN_LIQ : Nat := 1000
/-- 2^64: token amounts on Solana are u64. -/
def U64_LIM : Nat := 18446744073709551616
def GENOME_LEN : Nat := 80
def MAGIC0 : Nat := 0x45
def MAGIC1 : Nat := 0x47
def VERSION : Nat := 1

structure Point where
  x : Nat
  y : Nat
deriving Repr, DecidableEq

structure Genome where
  rebate   : Nat
  feeMin   : Nat
  feeMax   : Nat
  halfLife : Nat
  vol      : List Point
  drift    : List Point
deriving Repr, DecidableEq

def byteAt (b : List Nat) (o : Nat) : Nat := b.getD o 0

def rd32 (b : List Nat) (o : Nat) : Nat :=
  byteAt b o + 256 * byteAt b (o+1) + 65536 * byteAt b (o+2) + 16777216 * byteAt b (o+3)

def rdPoint (b : List Nat) (o : Nat) : Point := ⟨rd32 b o, rd32 b (o+4)⟩

def rdCurve (b : List Nat) (o : Nat) : List Point :=
  [rdPoint b o, rdPoint b (o+8), rdPoint b (o+16), rdPoint b (o+24)]

/-- Breakpoint x-coordinates strictly increase. -/
def xsIncreasing : List Point → Bool
  | p :: q :: rest => decide (p.x < q.x) && xsIncreasing (q :: rest)
  | _ => true

def curveOK (c : List Point) : Bool :=
  c.length == 4 && xsIncreasing c &&
    c.all (fun p => decide (p.x ≤ SIG_CAP) && decide (p.y ≤ MAX_FEE))

/-- The protocol envelope. The on-chain program refuses any genome that fails this. -/
def valid (g : Genome) : Bool :=
  decide (g.rebate ≤ 100) && decide (MIN_FEE ≤ g.feeMin) && decide (g.feeMin ≤ g.feeMax) &&
  decide (g.feeMax ≤ MAX_FEE) && decide (HL_MIN ≤ g.halfLife) && decide (g.halfLife ≤ HL_MAX) &&
  curveOK g.vol && curveOK g.drift

def fields (b : List Nat) : Genome :=
  { rebate := byteAt b 3, feeMin := rd32 b 4, feeMax := rd32 b 8, halfLife := rd32 b 12,
    vol := rdCurve b 16, drift := rdCurve b 48 }

def headerOK (b : List Nat) : Bool :=
  b.length == GENOME_LEN && b.all (fun x => decide (x < 256)) &&
    byteAt b 0 == MAGIC0 && byteAt b 1 == MAGIC1 && byteAt b 2 == VERSION

/-- Decode 80 bytes into a genome; `none` unless the header is right and the genome is valid. -/
def decode (b : List Nat) : Option Genome :=
  if headerOK b && valid (fields b) then some (fields b) else none

theorem decode_valid {b : List Nat} {g : Genome} (h : decode b = some g) : valid g = true := by
  unfold decode at h
  split at h
  · rename_i hc
    simp only [Option.some.injEq] at h
    subst h
    simp only [Bool.and_eq_true] at hc
    exact hc.2
  · contradiction

/-- What `valid` says, as plain inequalities. -/
theorem valid_bounds {g : Genome} (h : valid g = true) :
    g.rebate ≤ 100 ∧ MIN_FEE ≤ g.feeMin ∧ g.feeMin ≤ g.feeMax ∧ g.feeMax ≤ MAX_FEE ∧
    HL_MIN ≤ g.halfLife ∧ g.halfLife ≤ HL_MAX := by
  simp only [valid, Bool.and_eq_true, decide_eq_true_eq] at h
  omega

theorem valid_curves {g : Genome} (h : valid g = true) :
    xsIncreasing g.vol = true ∧ xsIncreasing g.drift = true := by
  simp only [valid, curveOK, Bool.and_eq_true] at h
  exact ⟨h.1.2.1.2, h.2.1.2⟩

end Calm
