/-
  The fee rule on 64-bit words, for compilers that take no lists (lean-svm compiles this one to
  Solana sBPF: lean-sbpf/), and the theorems that tie it to the proved rule.

  `ofBytes` reads a genome as `decode` does, the same little-endian fields at the same offsets, but
  into `UInt64` words, with each curve's four points as fixed fields instead of a list.

  * `feeOfU64_eq`: for every byte string that `decode` accepts, every volatility and the bits of
    every i32 drift, `feeOfU64` equals `feeOf` on the decoded genome. No word ever overflows,
    because `valid` caps every curve point (x ≤ 10^6, y ≤ 10^5) and the rebate.
  * `acceptU64_eq`: `acceptU64`, the same test on words, accepts exactly the byte strings that
    `decode` accepts.
-/
import Calm.Fee

namespace Calm

structure PtU where
  x : UInt64
  y : UInt64

structure GenomeU where
  rebate : UInt64
  feeMin : UInt64
  feeMax : UInt64
  halfLife : UInt64
  v0 : PtU
  v1 : PtU
  v2 : PtU
  v3 : PtU
  d0 : PtU
  d1 : PtU
  d2 : PtU
  d3 : PtU

/-- `lerp` on words. -/
@[inline] def lerpU (x0 y0 x1 y1 s : UInt64) : UInt64 :=
  if y0 ≤ y1 then y0 + (y1 - y0) * (s - x0) / (x1 - x0)
  else y0 - (y0 - y1) * (s - x0) / (x1 - x0)

/-- `interp` on a four-point curve, unrolled. -/
@[inline] def interpU (a b c d : PtU) (s : UInt64) : UInt64 :=
  if s ≤ a.x then a.y
  else if s < b.x then lerpU a.x a.y b.x b.y s
  else if s ≤ b.x then b.y
  else if s < c.x then lerpU b.x b.y c.x c.y s
  else if s ≤ c.x then c.y
  else if s < d.x then lerpU c.x c.y d.x d.y s
  else d.y

/-- The magnitude of the i32 whose bits are `drift`. -/
@[inline] def magU (drift : UInt64) : UInt64 :=
  if drift < 0x80000000 then drift else 0x100000000 - drift

/-- `feeRaw` on words, from the two curve readings. -/
@[inline] def rawU (v d rebate drift : UInt64) (dir : Dir) : UInt64 :=
  if drift == 0 then v
  else if decide (drift < 0x80000000) == dir.up then v + d
  else
    let q := d * rebate / 100
    if q ≤ v then v - q else 0

/-- `clampFee` on words. -/
@[inline] def clampU (r lo hi : UInt64) : UInt64 :=
  if r < lo then lo else if hi < r then hi else r

/-- `feeOf` on words. `vol` is a u32 and `drift` the bits of an i32, both zero-extended. -/
@[inline] def feeOfU64 (g : GenomeU) (vol drift : UInt64) (dir : Dir) : UInt64 :=
  clampU (rawU (interpU g.v0 g.v1 g.v2 g.v3 vol) (interpU g.d0 g.d1 g.d2 g.d3 (magU drift)) g.rebate drift dir)
    g.feeMin g.feeMax

/-- The i32 that 32 bits stand for. -/
def i32 (u : Nat) : Int := if u < 2147483648 then (u : Int) else (u : Int) - 4294967296

def ptOf (b : List Nat) (o : Nat) : PtU := ⟨UInt64.ofNat (rd32 b o), UInt64.ofNat (rd32 b (o + 4))⟩

/-- `decode`'s fields, as words. -/
def ofBytes (b : List Nat) : GenomeU :=
  { rebate := UInt64.ofNat (byteAt b 3), feeMin := UInt64.ofNat (rd32 b 4),
    feeMax := UInt64.ofNat (rd32 b 8), halfLife := UInt64.ofNat (rd32 b 12),
    v0 := ptOf b 16, v1 := ptOf b 24, v2 := ptOf b 32, v3 := ptOf b 40,
    d0 := ptOf b 48, d1 := ptOf b 56, d2 := ptOf b 64, d3 := ptOf b 72 }

/-- `curveOK` on a four-point curve of words. -/
@[inline] def curveU (a b c d : PtU) : Bool :=
  a.x < b.x && b.x < c.x && c.x < d.x &&
  a.x ≤ 1000000 && a.y ≤ 100000 && b.x ≤ 1000000 && b.y ≤ 100000 &&
  c.x ≤ 1000000 && c.y ≤ 100000 && d.x ≤ 1000000 && d.y ≤ 100000

/-- `decode`'s test, on the instruction's genome length, its first three bytes and its fields as words. -/
@[inline] def acceptU64 (len m0 m1 ver : UInt64) (g : GenomeU) : Bool :=
  len == 80 && m0 == 0x45 && m1 == 0x47 && ver == 1 &&
  g.rebate ≤ 100 && 100 ≤ g.feeMin && g.feeMin ≤ g.feeMax && g.feeMax ≤ 100000 &&
  10 ≤ g.halfLife && g.halfLife ≤ 216000 &&
  curveU g.v0 g.v1 g.v2 g.v3 && curveU g.d0 g.d1 g.d2 g.d3

/-! ### Words to numbers -/

theorem tn_add {a b : UInt64} (h : a.toNat + b.toNat < 2 ^ 64) : (a + b).toNat = a.toNat + b.toNat := by
  rw [UInt64.toNat_add]; exact Nat.mod_eq_of_lt h

theorem tn_mul {a b : UInt64} (h : a.toNat * b.toNat < 2 ^ 64) : (a * b).toNat = a.toNat * b.toNat := by
  rw [UInt64.toNat_mul]; exact Nat.mod_eq_of_lt h

theorem tn_sub {a b : UInt64} (h : b.toNat ≤ a.toNat) : (a - b).toNat = a.toNat - b.toNat :=
  UInt64.toNat_sub_of_le _ _ (UInt64.le_iff_toNat_le.mpr h)

theorem tn_div (a b : UInt64) : (a / b).toNat = a.toNat / b.toNat := UInt64.toNat_div a b

theorem tn_ofNat {n : Nat} (h : n < 2 ^ 64) : (UInt64.ofNat n).toNat = n := by
  simp [Nat.mod_eq_of_lt h]

/-- The point a word pair stands for. -/
def PtU.nat (p : PtU) : Point := ⟨p.x.toNat, p.y.toNat⟩

def PtU.ok (p : PtU) : Prop := p.x.toNat ≤ SIG_CAP ∧ p.y.toNat ≤ MAX_FEE

theorem lerpU_eq {x0 y0 x1 y1 s : UInt64} (h0 : x0.toNat < s.toNat) (h1 : s.toNat < x1.toNat)
    (hx : x1.toNat ≤ SIG_CAP) (hy0 : y0.toNat ≤ MAX_FEE) (hy1 : y1.toNat ≤ MAX_FEE) :
    (lerpU x0 y0 x1 y1 s).toNat = lerp x0.toNat y0.toNat x1.toNat y1.toNat s.toNat := by
  unfold SIG_CAP at hx; unfold MAX_FEE at hy0 hy1
  have hsx : (s - x0).toNat = s.toNat - x0.toNat := tn_sub (by omega)
  have hxx : (x1 - x0).toNat = x1.toNat - x0.toNat := tn_sub (by omega)
  have hpos : 0 < x1.toNat - x0.toNat := by omega
  have hle : s.toNat - x0.toNat ≤ x1.toNat - x0.toNat := by omega
  unfold lerpU lerp
  by_cases hy : y0.toNat ≤ y1.toNat
  · have hyw : y0 ≤ y1 := UInt64.le_iff_toNat_le.mpr hy
    rw [if_pos hyw, if_pos hy]
    have hyy : (y1 - y0).toNat = y1.toNat - y0.toNat := tn_sub hy
    have hprod : (y1.toNat - y0.toNat) * (s.toNat - x0.toNat) ≤ 100000 * 1000000 :=
      Nat.mul_le_mul (by omega) (by omega)
    have hm : ((y1 - y0) * (s - x0)).toNat = (y1.toNat - y0.toNat) * (s.toNat - x0.toNat) := by
      rw [tn_mul] <;> rw [hyy, hsx]; omega
    have hq : (y1.toNat - y0.toNat) * (s.toNat - x0.toNat) / (x1.toNat - x0.toNat) ≤ 100000 * 1000000 :=
      Nat.le_trans (Nat.div_le_self _ _) hprod
    rw [tn_add] <;> rw [tn_div, hm, hxx] <;> omega
  · have hyw : ¬ y0 ≤ y1 := fun h => hy (UInt64.le_iff_toNat_le.mp h)
    rw [if_neg hyw, if_neg hy]
    have hyy : (y0 - y1).toNat = y0.toNat - y1.toNat := tn_sub (by omega)
    have hprod : (y0.toNat - y1.toNat) * (s.toNat - x0.toNat) ≤ 100000 * 1000000 :=
      Nat.mul_le_mul (by omega) (by omega)
    have hm : ((y0 - y1) * (s - x0)).toNat = (y0.toNat - y1.toNat) * (s.toNat - x0.toNat) := by
      rw [tn_mul] <;> rw [hyy, hsx]; omega
    have hq : (y0.toNat - y1.toNat) * (s.toNat - x0.toNat) / (x1.toNat - x0.toNat) ≤ y0.toNat - y1.toNat :=
      Nat.div_le_of_le_mul (by rw [Nat.mul_comm (x1.toNat - x0.toNat)]; exact Nat.mul_le_mul_left _ hle)
    rw [tn_sub] <;> rw [tn_div, hm, hxx] <;> omega

theorem interpU_eq {a b c d : PtU} {s : UInt64} (ha : a.ok) (hb : b.ok) (hc : c.ok) (hd : d.ok) :
    (interpU a b c d s).toNat = interp [a.nat, b.nat, c.nat, d.nat] s.toNat := by
  obtain ⟨hax, hay⟩ := ha; obtain ⟨hbx, hby⟩ := hb; obtain ⟨hcx, hcy⟩ := hc; obtain ⟨hdx, hdy⟩ := hd
  simp only [interpU, interp, PtU.nat, UInt64.le_iff_toNat_le, UInt64.lt_iff_toNat_lt]
  by_cases h1 : s.toNat ≤ a.x.toNat
  · simp only [h1, if_true]
  by_cases h2 : s.toNat < b.x.toNat
  · simp only [h1, h2, if_true, if_false]; exact lerpU_eq (by omega) h2 hbx hay hby
  by_cases h3 : s.toNat ≤ b.x.toNat
  · simp only [h1, h2, h3, if_true, if_false]
  by_cases h4 : s.toNat < c.x.toNat
  · simp only [h1, h2, h3, h4, if_true, if_false]; exact lerpU_eq (by omega) h4 hcx hby hcy
  by_cases h5 : s.toNat ≤ c.x.toNat
  · simp only [h1, h2, h3, h4, h5, if_true, if_false]
  by_cases h6 : s.toNat < d.x.toNat
  · simp only [h1, h2, h3, h4, h5, h6, if_true, if_false]; exact lerpU_eq (by omega) h6 hdx hcy hdy
  · simp only [h1, h2, h3, h4, h5, h6, if_true, if_false]

theorem lerpCap {x0 y0 x1 y1 s : Nat} (h0 : y0 ≤ MAX_FEE) (h1 : y1 ≤ MAX_FEE) (hs : x0 < s) (hx : s < x1) :
    lerp x0 y0 x1 y1 s ≤ MAX_FEE := by
  unfold lerp
  have hle : (s - x0) ≤ (x1 - x0) := by omega
  split
  · have : (y1 - y0) * (s - x0) / (x1 - x0) ≤ y1 - y0 :=
      Nat.div_le_of_le_mul (by rw [Nat.mul_comm (x1 - x0)]; exact Nat.mul_le_mul_left _ hle)
    omega
  · exact Nat.le_trans (Nat.sub_le _ _) h0

theorem interpU_le {a b c d : PtU} {s : UInt64} (ha : a.ok) (hb : b.ok) (hc : c.ok) (hd : d.ok) :
    (interpU a b c d s).toNat ≤ MAX_FEE := by
  rw [interpU_eq ha hb hc hd]
  obtain ⟨-, hay⟩ := ha; obtain ⟨-, hby⟩ := hb; obtain ⟨-, hcy⟩ := hc; obtain ⟨-, hdy⟩ := hd
  simp only [interp, PtU.nat]
  by_cases h1 : s.toNat ≤ a.x.toNat
  · simp only [h1, if_true]; exact hay
  by_cases h2 : s.toNat < b.x.toNat
  · simp only [h1, h2, if_true, if_false]; exact lerpCap hay hby (by omega) h2
  by_cases h3 : s.toNat ≤ b.x.toNat
  · simp only [h1, h2, h3, if_true, if_false]; exact hby
  by_cases h4 : s.toNat < c.x.toNat
  · simp only [h1, h2, h3, h4, if_true, if_false]; exact lerpCap hby hcy (by omega) h4
  by_cases h5 : s.toNat ≤ c.x.toNat
  · simp only [h1, h2, h3, h4, h5, if_true, if_false]; exact hcy
  by_cases h6 : s.toNat < d.x.toNat
  · simp only [h1, h2, h3, h4, h5, h6, if_true, if_false]; exact lerpCap hcy hdy (by omega) h6
  · simp only [h1, h2, h3, h4, h5, h6, if_true, if_false]; exact hdy

/-! ### Reading the genome -/

theorem byteAt_lt {b : List Nat} (h : b.all (fun x => decide (x < 256)) = true) (o : Nat) : byteAt b o < 256 := by
  unfold byteAt
  rw [List.getD_eq_getElem?_getD]
  cases hb : b[o]? with
  | none => simp
  | some x =>
    simp only [Option.getD_some]
    have hm := List.mem_of_getElem? hb
    rw [List.all_eq_true] at h
    simpa using h x hm

theorem rd32_lt {b : List Nat} (h : b.all (fun x => decide (x < 256)) = true) (o : Nat) : rd32 b o < 2 ^ 32 := by
  unfold rd32
  have := byteAt_lt h o; have := byteAt_lt h (o+1); have := byteAt_lt h (o+2); have := byteAt_lt h (o+3)
  omega

theorem ptOf_nat {b : List Nat} (h : b.all (fun x => decide (x < 256)) = true) (o : Nat) :
    (ptOf b o).nat = rdPoint b o := by
  have h1 := rd32_lt h o; have h2 := rd32_lt h (o + 4)
  simp only [ptOf, PtU.nat, rdPoint]
  rw [tn_ofNat (by omega), tn_ofNat (by omega)]

theorem ptOf_ok {b : List Nat} (h : b.all (fun x => decide (x < 256)) = true) (o : Nat)
    (hx : (rdPoint b o).x ≤ SIG_CAP) (hy : (rdPoint b o).y ≤ MAX_FEE) : (ptOf b o).ok := by
  have e := ptOf_nat h o
  rw [← e] at hx hy
  exact ⟨hx, hy⟩

/-! ### The pieces of the fee -/

theorem clampU_eq (r lo hi : UInt64) : (clampU r lo hi).toNat = clampFee r.toNat lo.toNat hi.toNat := by
  unfold clampU clampFee
  simp only [UInt64.lt_iff_toNat_lt]
  split <;> (try split) <;> rfl

theorem magU_eq {drift : UInt64} (hd : drift.toNat < 2 ^ 32) : (magU drift).toNat = (i32 drift.toNat).natAbs := by
  unfold magU i32
  by_cases hp : drift.toNat < 2147483648
  · have hw : drift < 0x80000000 := UInt64.lt_iff_toNat_lt.mpr (by simpa using hp)
    rw [if_pos hw, if_pos hp]; simp
  · have hw : ¬ drift < 0x80000000 := fun hw => hp (by simpa using UInt64.lt_iff_toNat_lt.mp hw)
    rw [if_neg hw, if_neg hp, tn_sub (by simp; omega)]
    simp; omega

theorem rawU_eq {v d rebate drift : UInt64} (dir : Dir) (hv : v.toNat ≤ MAX_FEE) (hd : d.toNat ≤ MAX_FEE)
    (hr : rebate.toNat ≤ 255) (hdr : drift.toNat < 2 ^ 32) :
    (rawU v d rebate drift dir).toNat =
      if i32 drift.toNat = 0 then v.toNat
      else if decide (0 < i32 drift.toNat) = dir.up then v.toNat + d.toNat
      else v.toNat - d.toNat * rebate.toNat / 100 := by
  unfold MAX_FEE at hv hd
  have hm : (d * rebate).toNat = d.toNat * rebate.toNat :=
    tn_mul (Nat.lt_of_le_of_lt (Nat.mul_le_mul hd hr) (by decide))
  have hq : (d * rebate / 100).toNat = d.toNat * rebate.toNat / 100 := by rw [tn_div, hm]; rfl
  unfold rawU i32
  by_cases h0 : drift.toNat = 0
  · have : (drift == 0) = true := by simp [← UInt64.toNat_inj, h0]
    simp [this, h0]
  have hz : (drift == 0) = false := by simp [← UInt64.toNat_inj, h0]
  rw [hz]; simp only [Bool.false_eq_true, if_false]
  by_cases hp : drift.toNat < 2147483648
  · have hw : decide (drift < 0x80000000) = true := by simpa [UInt64.lt_iff_toNat_lt] using hp
    have hi : ((drift.toNat : Int) = 0) = False := by simp; omega
    have hpos : decide (0 < (drift.toNat : Int)) = true := by simp; omega
    simp only [hp, if_true, hi, if_false, hw, hpos]
    cases hdir : dir.up
    · simp only [beq_iff_eq, Bool.true_eq_false, decide_false, if_false]
      split
      · rename_i hle; rw [tn_sub (UInt64.le_iff_toNat_le.mp hle), hq]
      · rename_i hlt
        have : v.toNat < d.toNat * rebate.toNat / 100 := by
          rw [← hq]; exact Nat.lt_of_not_le (fun h => hlt (UInt64.le_iff_toNat_le.mpr h))
        simp; omega
    · simp only [beq_self_eq_true, if_true, decide_true]
      exact tn_add (by omega)
  · have hw : decide (drift < 0x80000000) = false := by simpa [UInt64.lt_iff_toNat_lt] using hp
    have hi : (((drift.toNat : Int) - 4294967296) = 0) = False := by simp; omega
    have hpos : decide (0 < (drift.toNat : Int) - 4294967296) = false := by simp; omega
    simp only [hp, if_false, hi, hw, hpos]
    cases hdir : dir.up
    · simp only [beq_self_eq_true, if_true, decide_true]
      exact tn_add (by omega)
    · simp only [beq_iff_eq, Bool.false_eq_true, decide_false, if_false]
      split
      · rename_i hle; rw [tn_sub (UInt64.le_iff_toNat_le.mp hle), hq]
      · rename_i hlt
        have : v.toNat < d.toNat * rebate.toNat / 100 := by
          rw [← hq]; exact Nat.lt_of_not_le (fun h => hlt (UInt64.le_iff_toNat_le.mpr h))
        simp; omega

theorem curve4 {p0 p1 p2 p3 : Point} (h : curveOK [p0, p1, p2, p3] = true) :
    p0.x ≤ SIG_CAP ∧ p0.y ≤ MAX_FEE ∧ p1.x ≤ SIG_CAP ∧ p1.y ≤ MAX_FEE ∧
    p2.x ≤ SIG_CAP ∧ p2.y ≤ MAX_FEE ∧ p3.x ≤ SIG_CAP ∧ p3.y ≤ MAX_FEE := by
  simp only [curveOK, List.all_cons, List.all_nil, Bool.and_eq_true, decide_eq_true_eq, Bool.and_true] at h
  obtain ⟨-, ⟨a, b⟩, ⟨c, d⟩, ⟨e, f⟩, ⟨g, i⟩⟩ := h
  exact ⟨a, b, c, d, e, f, g, i⟩

/-! ### The theorem -/

/-- For every byte string `decode` accepts, every volatility and the bits of every i32 drift,
    the word version computes exactly `feeOf` on the decoded genome. -/
theorem feeOfU64_eq {b : List Nat} {g : Genome} (h : decode b = some g) (vol drift : UInt64)
    (hd : drift.toNat < 2 ^ 32) (dir : Dir) :
    (feeOfU64 (ofBytes b) vol drift dir).toNat = feeOf g vol.toNat (i32 drift.toNat) dir := by
  have hval : valid g = true := decode_valid h
  have hb : headerOK b = true ∧ g = fields b := by
    unfold decode at h
    by_cases hc : (headerOK b && valid (fields b)) = true
    · rw [if_pos hc] at h
      exact ⟨(Bool.and_eq_true _ _ ▸ hc).1, (Option.some.inj h).symm⟩
    · rw [if_neg hc] at h; contradiction
  obtain ⟨hh, rfl⟩ := hb
  have hbytes : b.all (fun x => decide (x < 256)) = true := by
    simp only [headerOK, Bool.and_eq_true] at hh; exact hh.1.1.1.2
  have hvb := valid_bounds hval
  have hcv : curveOK (rdCurve b 16) = true ∧ curveOK (rdCurve b 48) = true := by
    simp only [valid, Bool.and_eq_true] at hval; exact ⟨hval.1.2, hval.2⟩
  obtain ⟨hv0x, hv0y, hv1x, hv1y, hv2x, hv2y, hv3x, hv3y⟩ := curve4 hcv.1
  obtain ⟨hd0x, hd0y, hd1x, hd1y, hd2x, hd2y, hd3x, hd3y⟩ := curve4 hcv.2
  have ok := ptOf_ok hbytes
  have nat := ptOf_nat hbytes
  obtain ⟨hreb, -, -, -, -, -⟩ := hvb
  simp only [fields] at hreb
  have e3 : (UInt64.ofNat (byteAt b 3)).toNat = byteAt b 3 := tn_ofNat (by have := byteAt_lt hbytes 3; omega)
  have e4 : (UInt64.ofNat (rd32 b 4)).toNat = rd32 b 4 := tn_ofNat (by have := rd32_lt hbytes 4; omega)
  have e8 : (UInt64.ofNat (rd32 b 8)).toNat = rd32 b 8 := tn_ofNat (by have := rd32_lt hbytes 8; omega)
  have aV := interpU_eq (s := vol) (ok 16 hv0x hv0y) (ok 24 hv1x hv1y) (ok 32 hv2x hv2y) (ok 40 hv3x hv3y)
  have aD := interpU_eq (s := magU drift) (ok 48 hd0x hd0y) (ok 56 hd1x hd1y) (ok 64 hd2x hd2y) (ok 72 hd3x hd3y)
  have lV := interpU_le (s := vol) (ok 16 hv0x hv0y) (ok 24 hv1x hv1y) (ok 32 hv2x hv2y) (ok 40 hv3x hv3y)
  have lD := interpU_le (s := magU drift) (ok 48 hd0x hd0y) (ok 56 hd1x hd1y) (ok 64 hd2x hd2y) (ok 72 hd3x hd3y)
  simp only [nat] at aV aD
  unfold feeOfU64
  simp only [ofBytes]
  rw [clampU_eq, rawU_eq dir lV lD (by rw [e3]; have := byteAt_lt hbytes 3; omega) hd, aV, aD, magU_eq hd, e3, e4, e8]
  rfl

/-- The word test accepts exactly the byte strings that `decode` accepts (any string of bytes
    shorter than 2^64, read at the same offsets). -/
theorem acceptU64_eq {b : List Nat} (hbytes : b.all (fun x => decide (x < 256)) = true) (hlen : b.length < 2 ^ 64) :
    acceptU64 (UInt64.ofNat b.length) (UInt64.ofNat (byteAt b 0)) (UInt64.ofNat (byteAt b 1))
      (UInt64.ofNat (byteAt b 2)) (ofBytes b) = (decode b).isSome := by
  have hdec : (decode b).isSome = (headerOK b && valid (fields b)) := by
    unfold decode; split <;> simp_all
  rw [hdec]
  have bt := byteAt_lt hbytes
  have rd := rd32_lt hbytes
  have eb : ∀ o, (UInt64.ofNat (byteAt b o)).toNat = byteAt b o := fun o => tn_ofNat (by have := bt o; omega)
  have er : ∀ o, (UInt64.ofNat (rd32 b o)).toNat = rd32 b o := fun o => tn_ofNat (by have := rd o; omega)
  have el : (UInt64.ofNat b.length).toNat = b.length := tn_ofNat hlen
  rw [Bool.eq_iff_iff]
  simp only [headerOK, valid, curveOK, xsIncreasing, Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq,
    List.all_cons, List.all_nil, Bool.and_true, hbytes, true_and, and_true]
  simp only [fields, rdCurve, List.all_cons, List.all_nil, Bool.and_true, Bool.and_eq_true, decide_eq_true_eq,
    xsIncreasing, true_and, and_true]
  simp only [acceptU64, curveU, ofBytes, ptOf, fields, rdCurve, rdPoint, Bool.and_eq_true, beq_iff_eq,
    decide_eq_true_eq, List.length_cons, List.length_nil, UInt64.le_iff_toNat_le, UInt64.lt_iff_toNat_lt,
    ← UInt64.toNat_inj, eb, er, el, GENOME_LEN, MAGIC0, MAGIC1, VERSION, MIN_FEE, MAX_FEE, HL_MIN, HL_MAX,
    SIG_CAP, UInt64.reduceToNat, Nat.reduceAdd, xsIncreasing, true_and, and_true,
    List.all_cons, List.all_nil, Bool.and_true]
  omega

end Calm
