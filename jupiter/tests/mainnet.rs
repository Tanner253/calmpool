//! The calm mainnet pool's whole history, replayed through the adapter, and a difftest of the
//! adapter against calm-core.
//!
//! The pool has had 12 transactions since it opened (2026-12-20), two of them swaps. Starting from
//! the empty pool that `init` writes, the replay applies each deposit with calm-core and quotes
//! each swap through the adapter. It builds the pool account Jupiter would have read just before
//! that swap and quotes at the slot the swap landed in. Each quote must equal what the program
//! logged on chain, and the state after the last deposit must equal the committed snapshot,
//! byte for byte, in reserves, supply and fee signal.
//!
//! The difftest quotes random pool states, slots, amounts and directions, and some genomes it
//! cannot decode, through the adapter's account parsing. It checks each against `calm_core::swap`
//! on the same values.
use base64::{engine::general_purpose::STANDARD, Engine};
use calm_core::{add_liquidity, decode, swap, Dir, Pool, Sig, FEE_DEN};
use calm_jupiter::{parse_pool, CalmAmm, PROGRAM_ID};
use jupiter_amm_interface::{Amm, AmmContext, ClockRef, FlowType, KeyedAccount, QuoteParams, SwapMode};
use rust_decimal::Decimal;
use solana_account::Account;
use solana_pubkey::Pubkey;
use std::collections::HashMap;
use std::sync::atomic::Ordering;

const POOL: Pubkey = Pubkey::from_str_const("Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM");
const COIN: Pubkey = Pubkey::from_str_const("5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump");
const WSOL: Pubkey = Pubkey::from_str_const("So11111111111111111111111111111111111111112");

/// The fee rules from proofs/Certs/Mainnet/Gen0000.lean and Gen0001.lean, the 80 bytes the pool
/// held at each swap. A test below checks both against the certificates when proofs/ exists.
const GEN0: [u8; 80] = [69, 71, 1, 59, 76, 4, 0, 0, 160, 134, 1, 0, 188, 0, 0, 0, 17, 0, 0, 0, 188, 1, 0, 0, 35, 1, 0, 0, 80, 26, 0, 0, 241, 1, 0, 0, 98, 27, 0, 0, 84, 3, 0, 0, 160, 134, 1, 0, 12, 0, 0, 0, 99, 0, 0, 0, 174, 2, 0, 0, 149, 0, 0, 0, 231, 4, 0, 0, 19, 1, 0, 0, 219, 20, 0, 0, 179, 0, 0, 0];
const GEN1: [u8; 80] = [69, 71, 1, 13, 136, 3, 0, 0, 13, 127, 1, 0, 117, 0, 0, 0, 8, 0, 0, 0, 221, 1, 0, 0, 151, 0, 0, 0, 61, 29, 0, 0, 246, 1, 0, 0, 61, 29, 0, 0, 84, 3, 0, 0, 9, 127, 1, 0, 19, 0, 0, 0, 68, 0, 0, 0, 177, 2, 0, 0, 171, 0, 0, 0, 213, 6, 0, 0, 187, 0, 0, 0, 147, 26, 0, 0, 104, 1, 0, 0];
/// The pool account at slot 483997253 (tests/pool-snapshot.json).
fn snapshot() -> (u64, Vec<u8>) {
    let j: serde_json::Value = serde_json::from_str(&std::fs::read_to_string("tests/pool-snapshot.json").unwrap()).unwrap();
    (j["slot"].as_u64().unwrap(), STANDARD.decode(j["data"].as_str().unwrap()).unwrap())
}

/// The fixture's account for a key (bincode Account, written by jupiter/snapshot.mjs), read once.
fn fixture(k: &Pubkey) -> Account {
    static MINTS: std::sync::OnceLock<HashMap<Pubkey, Account>> = std::sync::OnceLock::new();
    let read = |k: &Pubkey| -> Account {
        bincode::deserialize_from(std::fs::File::open(format!("tests/fixtures/accounts/{POOL}/{k}.bin")).unwrap()).unwrap()
    };
    MINTS.get_or_init(|| [COIN, WSOL].iter().map(|k| (*k, read(k))).collect())[k].clone()
}

/// `base` with the pool's state and rule replaced, in the program's layout (program/src/state.rs).
fn with_state(base: &[u8], generation: u32, p: &Pool, genome: &[u8; 80]) -> Vec<u8> {
    let mut d = base.to_vec();
    d[12..16].copy_from_slice(&generation.to_le_bytes());
    d[216..224].copy_from_slice(&p.ra.to_le_bytes());
    d[224..232].copy_from_slice(&p.rb.to_le_bytes());
    d[232..240].copy_from_slice(&p.supply.to_le_bytes());
    d[240..244].copy_from_slice(&p.sig.vol.to_le_bytes());
    d[244..248].copy_from_slice(&p.sig.drift.to_le_bytes());
    d[248..256].copy_from_slice(&p.sig.anchor.to_le_bytes());
    d[256..336].copy_from_slice(genome);
    d
}

/// The adapter as Jupiter runs it: from_keyed_account, then update with the accounts it asks for
/// (the real mint accounts from the fixtures), the clock at `slot`.
fn adapter(data: Vec<u8>, slot: u64) -> CalmAmm {
    let ctx = AmmContext { clock_ref: ClockRef::default() };
    ctx.clock_ref.slot.store(slot, Ordering::Relaxed);
    let acct = Account { lamports: 1, data, owner: PROGRAM_ID, executable: false, rent_epoch: 0 };
    let mut amm = CalmAmm::from_keyed_account(&KeyedAccount { key: POOL, account: acct.clone(), params: None }, &ctx).unwrap();
    let mut m: HashMap<Pubkey, Box<Account>> = HashMap::new();
    for k in amm.get_accounts_to_update() {
        m.insert(k, Box::new(if k == POOL { acct.clone() } else { fixture(&k) }));
    }
    amm.update(&m).unwrap();
    amm
}

fn qp(amount: u64, input_mint: Pubkey, output_mint: Pubkey) -> QuoteParams {
    QuoteParams { amount, input_mint, output_mint, swap_mode: SwapMode::ExactIn, flow_type: FlowType::default() }
}

/// A deposit as the program logs it (calm:add a= b= shares=): calm-core's add with the logged
/// amounts as the maximums must take exactly those amounts and mint exactly those shares.
fn deposit(p: &Pool, a: u64, b: u64, shares: u64) -> Pool {
    let r = add_liquidity(p, a, b, 0).expect("the deposit replays");
    assert_eq!((r.a_in, r.b_in, r.shares), (a, b, shares), "deposit a={a} b={b}");
    r.pool
}

#[test]
fn mainnet_history_replays_exactly() {
    let (snap_slot, base) = snapshot();
    // init 3HADQtCi… at slot 483984718: the empty pool, signal anchored at that slot, rule 0
    let mut p = Pool { ra: 0, rb: 0, supply: 0, sig: Sig { vol: 0, drift: 0, anchor: 483_984_718 } };
    // add 4QUm48fm… at 483984785
    p = deposit(&p, 14_000_000_000_000, 1_097_030_000, 123_929_091_629);

    // swap 4A4yUHGJ… at slot 483988113: 0.1 SOL in, logged out=1168382180931 fee_ppm=1100 vol=1823 drift=1823
    let amm = adapter(with_state(&base, 0, &p, &GEN0), 483_988_113);
    let q = amm.quote(&qp(100_000_000, WSOL, COIN)).unwrap();
    assert_eq!(q.out_amount, 1_168_382_180_931, "4A4yUHGJ out");
    assert_eq!(q.fee_pct, Decimal::from(1100u32) / Decimal::from(FEE_DEN), "4A4yUHGJ fee_ppm");
    let r = swap(&decode(&GEN0).unwrap(), &p, Dir::BToA, 100_000_000, q.out_amount, 483_988_113).unwrap();
    assert_eq!((r.pool.sig.vol, r.pool.sig.drift), (1823, 1823), "4A4yUHGJ signal");
    assert_eq!(q.fee_amount, r.fee_amt);
    p = r.pool;

    // propose 376cEg58… and activate 46coFE49… (483990815): the rule becomes version 2; reserves untouched
    // swap 5cqFG75N… at slot 483995465: 0.5 SOL in, logged out=3778198832167 fee_ppm=904 vol=8354 drift=8354
    let amm = adapter(with_state(&base, 1, &p, &GEN1), 483_995_465);
    let q = amm.quote(&qp(500_000_000, WSOL, COIN)).unwrap();
    assert_eq!(q.out_amount, 3_778_198_832_167, "5cqFG75N out");
    assert_eq!(q.fee_pct, Decimal::from(904u32) / Decimal::from(FEE_DEN), "5cqFG75N fee_ppm");
    let r = swap(&decode(&GEN1).unwrap(), &p, Dir::BToA, 500_000_000, q.out_amount, 483_995_465).unwrap();
    assert_eq!((r.pool.sig.vol, r.pool.sig.drift), (8354, 8354), "5cqFG75N signal");
    p = r.pool;

    // add 3sgmerA2… (483995580) and 3EQCGwDZ… (483995611), the last pool transactions before the snapshot
    p = deposit(&p, 5_334_860_896_309, 1_000_000_000, 73_027_048_802);
    p = deposit(&p, 57_083_011_578, 10_700_000, 781_389_422);
    let v = parse_pool(&base).unwrap();
    assert_eq!((v.pool, v.genome, v.generation), (p, GEN1, 1), "replayed state = on-chain pool at slot {snap_slot}");

    // and the adapter on the unmodified snapshot quotes the same as calm-core on the replayed state
    let amm = adapter(base.clone(), snap_slot);
    for (amt, i, o, dir) in [(100_000_000, WSOL, COIN, Dir::BToA), (1_000_000_000_000, COIN, WSOL, Dir::AToB)] {
        let want = swap(&decode(&GEN1).unwrap(), &p, dir, amt, 0, snap_slot).unwrap();
        assert_eq!(amm.quote(&qp(amt, i, o)).unwrap().out_amount, want.out);
    }
}

#[test]
fn genomes_match_the_certificates() {
    for (f, g) in [("Gen0000", GEN0), ("Gen0001", GEN1)] {
        let Ok(s) = std::fs::read_to_string(format!("../proofs/Certs/Mainnet/{f}.lean")) else {
            eprintln!("../proofs not here (standalone SDK copy): skipped");
            return;
        };
        let list = s.split("def rule : List Nat := [").nth(1).unwrap().split(']').next().unwrap();
        let bytes: Vec<u8> = list.split(',').map(|x| x.trim().parse().unwrap()).collect();
        assert_eq!(bytes, g, "{f}");
    }
}

/// xorshift64*: deterministic, no dependency.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    /// log-uniform below 2^bits, so small and large values both come up
    fn logu(&mut self, bits: u32) -> u64 {
        let b = 1 + self.next() % bits as u64;
        self.next() >> (64 - b)
    }
}

#[test]
fn difftest_against_core() {
    let (_, base) = snapshot();
    let mut rng = Rng(20_261_220);
    let (mut quoted, mut rejected, mut bad_rule) = (0, 0, 0);
    for i in 0..200_000 {
        let mut genome = if rng.next() % 2 == 0 { GEN0 } else { GEN1 };
        if i % 50 == 0 {
            // a corrupted rule: the adapter must refuse exactly when calm-core cannot decode it
            let k = (rng.next() % 80) as usize;
            genome[k] = rng.next() as u8;
        }
        let anchor = 483_000_000 + rng.next() % 10_000_000;
        let p = Pool {
            ra: rng.logu(60),
            rb: rng.logu(50),
            supply: rng.logu(60),
            sig: Sig { vol: (rng.next() % 30_000) as u32, drift: (rng.next() % 60_000) as i32 - 30_000, anchor },
        };
        let now = anchor.saturating_sub(rng.next() % 4 * 100) + rng.logu(24);
        let a_to_b = rng.next() % 2 == 0;
        let amt = rng.logu(62);
        let (dir, i_m, o_m) = if a_to_b { (Dir::AToB, COIN, WSOL) } else { (Dir::BToA, WSOL, COIN) };
        let amm = adapter(with_state(&base, 1, &p, &genome), now);
        let got = amm.quote(&qp(amt, i_m, o_m));
        match decode(&genome) {
            None => {
                assert!(got.is_err() && !amm.is_active(), "case {i}: undecodable rule must not quote");
                bad_rule += 1;
            }
            Some(g) => match swap(&g, &p, dir, amt, 0, now) {
                None => {
                    assert!(got.is_err(), "case {i}: core rejects, adapter quoted {got:?}");
                    rejected += 1;
                }
                Some(r) => {
                    let q = got.unwrap_or_else(|e| panic!("case {i}: core quotes {}, adapter: {e}", r.out));
                    assert_eq!((q.in_amount, q.out_amount, q.fee_amount), (amt, r.out, r.fee_amt), "case {i}");
                    assert_eq!(q.fee_pct, Decimal::from(r.fee) / Decimal::from(FEE_DEN), "case {i}");
                    assert_eq!(q.fee_mint, i_m);
                    quoted += 1;
                }
            },
        }
    }
    println!("difftest: {quoted} quotes equal, {rejected} rejections equal, {bad_rule} undecodable rules refused");
    assert!(quoted > 60_000 && rejected > 2_000, "the sample covers both outcomes");
}
