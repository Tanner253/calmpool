//! calm-stake on LiteSVM, loading the built program (bash stake/build.sh, then bash stake/build.sh test).
//! Instructions are built by hand (Anchor's sighash discriminators, Borsh arguments) and accounts read by
//! their byte layout, so these tests check the program as a client sees it.
use litesvm::LiteSVM;
use litesvm_token::{spl_token, CreateAssociatedTokenAccount, CreateMint, MintTo};
use sha2::{Digest, Sha256};
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

const PROGRAM: &str = "stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr";
const SYSTEM: Address = Address::new_from_array([0; 32]);
const DAY: i64 = 86_400;
const ONE: u64 = 1_000_000; // one $calm (6 decimals)
const SOL: u64 = 1_000_000_000;
const PRECISION: u128 = 1_000_000_000_000_000_000;
const ENTRY_TAG: u128 = 1 << 127;

fn pid() -> Address { PROGRAM.parse().unwrap() }
fn t22() -> Address { spl_token::ID }
fn disc(name: &str) -> [u8; 8] { Sha256::digest(format!("global:{name}").as_bytes())[..8].try_into().unwrap() }
fn config() -> Address { Address::find_program_address(&[b"config"], &pid()).0 }
const ATA: &str = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
/// the vault: the config account's associated token account for the mint
fn vault_of(mint: &Address) -> Address { Address::find_program_address(&[config().as_ref(), t22().as_ref(), mint.as_ref()], &ATA.parse().unwrap()).0 }
fn position(owner: &Address, id: u64) -> Address { Address::find_program_address(&[b"position", owner.as_ref(), &id.to_le_bytes()], &pid()).0 }

struct Env { svm: LiteSVM, admin: Keypair, mint: Address, clock: i64 }

impl Env {
    fn new() -> Env {
        let so = std::env::var("CALM_STAKE_SO").expect("CALM_STAKE_SO: the built calm_stake.so");
        Self::from_program(so)
    }
    fn from_program(so: String) -> Env {
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(pid(), so).unwrap();
        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 100 * SOL).unwrap();
        let mint = CreateMint::new(&mut svm, &admin).decimals(6).token_program_id(&t22()).send().unwrap();
        let mut e = Env { svm, admin, mint, clock: 1_800_000_000 };
        e.set_time(e.clock);
        e
    }
    fn set_time(&mut self, t: i64) {
        self.clock = t;
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = t;
        self.svm.set_sysvar(&c);
    }
    fn user(&mut self, calm: u64) -> (Keypair, Address) {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), 10 * SOL).unwrap();
        let ata = CreateAssociatedTokenAccount::new(&mut self.svm, &k, &self.mint).owner(&k.pubkey()).token_program_id(&t22()).send().unwrap();
        if calm > 0 { MintTo::new(&mut self.svm, &self.admin, &self.mint, &ata, calm).token_program_id(&t22()).send().unwrap(); }
        (k, ata)
    }
    fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<(), String> {
        self.svm.expire_blockhash();
        let msg = Message::new(&[ix], Some(&signers[0].pubkey()));
        let tx = Transaction::new(signers, msg, self.svm.latest_blockhash());
        self.svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?} {}", e.err, e.meta.logs.join(" | ")))
    }
    fn vault(&self) -> Address { vault_of(&self.mint) }
    /// what a client does: create the config's associated token account, then initialize with it
    fn init(&mut self) -> Result<(), String> {
        let a = self.admin.insecure_clone();
        let made = CreateAssociatedTokenAccount::new(&mut self.svm, &a, &self.mint).owner(&config()).token_program_id(&t22()).send().unwrap();
        assert_eq!(made, self.vault());
        self.init_with(made)
    }
    fn init_with(&mut self, vault: Address) -> Result<(), String> {
        let ix = Instruction::new_with_bytes(pid(), &disc("initialize"), vec![
            AccountMeta::new(self.admin.pubkey(), true), AccountMeta::new(config(), false), AccountMeta::new_readonly(self.mint, false),
            AccountMeta::new_readonly(vault, false), AccountMeta::new_readonly(t22(), false), AccountMeta::new_readonly(SYSTEM, false),
        ]);
        let a = self.admin.insecure_clone();
        self.send(ix, &[&a])
    }
    fn stake_ix(&self, owner: &Address, tokens: &Address, amount: u64, tier: u8, id: u64, vault_acc: Address, mint: Address) -> Instruction {
        let mut d = disc("stake").to_vec();
        d.extend(amount.to_le_bytes()); d.push(tier); d.extend(id.to_le_bytes());
        Instruction::new_with_bytes(pid(), &d, vec![
            AccountMeta::new(*owner, true), AccountMeta::new(config(), false), AccountMeta::new(position(owner, id), false),
            AccountMeta::new_readonly(mint, false), AccountMeta::new(*tokens, false), AccountMeta::new(vault_acc, false),
            AccountMeta::new_readonly(t22(), false), AccountMeta::new_readonly(SYSTEM, false),
        ])
    }
    fn stake(&mut self, k: &Keypair, tokens: &Address, amount: u64, tier: u8, id: u64) -> Result<(), String> {
        let ix = self.stake_ix(&k.pubkey(), tokens, amount, tier, id, self.vault(), self.mint);
        self.send(ix, &[k])
    }
    fn fund(&mut self, k: &Keypair, lamports: u64) -> Result<(), String> {
        let mut d = disc("fund").to_vec(); d.extend(lamports.to_le_bytes());
        let ix = Instruction::new_with_bytes(pid(), &d, vec![AccountMeta::new(k.pubkey(), true), AccountMeta::new(config(), false), AccountMeta::new_readonly(SYSTEM, false)]);
        self.send(ix, &[k])
    }
    fn claim_ix(signer: &Address, pos: Address) -> Instruction {
        Instruction::new_with_bytes(pid(), &disc("claim"), vec![AccountMeta::new(*signer, true), AccountMeta::new(config(), false), AccountMeta::new(pos, false)])
    }
    fn claim(&mut self, k: &Keypair, id: u64) -> Result<(), String> { let ix = Env::claim_ix(&k.pubkey(), position(&k.pubkey(), id)); self.send(ix, &[k]) }
    fn unstake_ix(&self, signer: &Address, pos: Address, tokens: &Address) -> Instruction {
        Instruction::new_with_bytes(pid(), &disc("unstake"), vec![
            AccountMeta::new(*signer, true), AccountMeta::new(config(), false), AccountMeta::new(pos, false),
            AccountMeta::new_readonly(self.mint, false), AccountMeta::new(*tokens, false), AccountMeta::new(self.vault(), false),
            AccountMeta::new_readonly(t22(), false),
        ])
    }
    fn unstake(&mut self, k: &Keypair, tokens: &Address, id: u64) -> Result<(), String> { let ix = self.unstake_ix(&k.pubkey(), position(&k.pubkey(), id), tokens); self.send(ix, &[k]) }
    fn set_tiers(&mut self, k: &Keypair, tiers: [(u32, u16); 3]) -> Result<(), String> {
        let mut d = disc("set_tiers").to_vec();
        for (days, w) in tiers { d.extend(days.to_le_bytes()); d.extend(w.to_le_bytes()); }
        let ix = Instruction::new_with_bytes(pid(), &d, vec![AccountMeta::new_readonly(k.pubkey(), true), AccountMeta::new(config(), false)]);
        self.send(ix, &[k])
    }
    fn data(&self, a: &Address) -> Vec<u8> { self.svm.get_account(a).map(|x| x.data).unwrap_or_default() }
    fn lamports(&self, a: &Address) -> u64 { self.svm.get_balance(a).unwrap_or(0) }
    fn tokens(&self, a: &Address) -> u64 { let d = self.data(a); u64::from_le_bytes(d[64..72].try_into().unwrap()) }
    fn cfg(&self) -> Cfg { Cfg::read(&self.data(&config())) }
    fn pos(&self, owner: &Address, id: u64) -> Option<Pos> { let d = self.data(&position(owner, id)); if d.len() < 8 { None } else { Some(Pos::read(&d)) } }
    /// Read either on-chain layout and limit payouts to recorded funds.
    fn claimable(&self, owner: &Address, id: u64) -> u64 {
        let (c, p) = (self.cfg(), self.pos(owner, id).unwrap());
        let due = if p.debt & ENTRY_TAG != 0 {
            p.weighted * (c.acc - (p.debt ^ ENTRY_TAG)) / PRECISION - p.claimed as u128
        } else {
            p.weighted * (c.acc / PRECISION) + p.weighted * (c.acc % PRECISION) / PRECISION - p.debt
        };
        due.min((c.funded - c.claimed) as u128) as u64
    }
    /// Emulate the exact debt a position opened with on the original program.
    fn legacy_at_entry(&mut self, owner: &Address, id: u64) {
        let addr = position(owner, id);
        let mut account = self.svm.get_account(&addr).unwrap();
        let p = Pos::read(&account.data);
        assert_eq!(p.claimed, 0);
        let old_debt = p.weighted * self.cfg().acc / PRECISION;
        account.data[91..107].copy_from_slice(&old_debt.to_le_bytes());
        self.svm.set_account(addr, account).unwrap();
    }
}

fn u128_at(d: &[u8], o: usize) -> u128 { u128::from_le_bytes(d[o..o + 16].try_into().unwrap()) }
fn u64_at(d: &[u8], o: usize) -> u64 { u64::from_le_bytes(d[o..o + 8].try_into().unwrap()) }
fn i64_at(d: &[u8], o: usize) -> i64 { i64::from_le_bytes(d[o..o + 8].try_into().unwrap()) }

#[derive(Debug)]
struct Cfg { admin: Address, mint: Address, vault: Address, tiers: [(u32, u16); 3], acc: u128, total_weighted: u128, total_staked: u64, funded: u64, claimed: u64, positions: u64 }
impl Cfg {
    fn read(d: &[u8]) -> Cfg {
        // disc 8 | admin 32 | mint 32 | vault 32 | token_program 32 | decimals 1 | bump 1 | tiers 3 x (u32, u16) | acc u128 | total_weighted u128 | 4 x u64
        let addr = |o: usize| Address::new_from_array(d[o..o + 32].try_into().unwrap());
        let t = |i: usize| { let o = 138 + i * 6; (u32::from_le_bytes(d[o..o + 4].try_into().unwrap()), u16::from_le_bytes(d[o + 4..o + 6].try_into().unwrap())) };
        Cfg { admin: addr(8), mint: addr(40), vault: addr(72), tiers: [t(0), t(1), t(2)], acc: u128_at(d, 156), total_weighted: u128_at(d, 172), total_staked: u64_at(d, 188), funded: u64_at(d, 196), claimed: u64_at(d, 204), positions: u64_at(d, 212) }
    }
}
#[derive(Debug)]
struct Pos { owner: Address, amount: u64, tier: u8, weight_bps: u16, weighted: u128, start: i64, unlock: i64, debt: u128, claimed: u64 }
impl Pos {
    fn read(d: &[u8]) -> Pos {
        // disc 8 | owner 32 | id 8 | amount 8 | tier 1 | weight_bps 2 | weighted 16 | start 8 | unlock 8 | debt 16 | claimed 8 | bump 1
        Pos { owner: Address::new_from_array(d[8..40].try_into().unwrap()), amount: u64_at(d, 48), tier: d[56], weight_bps: u16::from_le_bytes(d[57..59].try_into().unwrap()), weighted: u128_at(d, 59), start: i64_at(d, 75), unlock: i64_at(d, 83), debt: u128_at(d, 91), claimed: u64_at(d, 107) }
    }
}

fn fails_with(r: Result<(), String>, what: &str) { let e = r.expect_err("should fail"); assert!(e.contains(what), "expected {what}, got {e}"); }

#[test]
fn initialize_once_with_the_default_tiers() {
    let mut e = Env::new();
    // a vault that is not the config's associated token account is refused
    let (stranger, s_ata) = e.user(0);
    let _ = stranger;
    fails_with(e.init_with(s_ata), "BadTokenAccount");
    e.init().unwrap();
    let c = e.cfg();
    assert_eq!((c.admin, c.mint, c.vault), (e.admin.pubkey(), e.mint, e.vault()));
    assert_eq!(c.tiers, [(7, 10_000), (30, 15_000), (90, 25_000)]);
    assert_eq!((c.acc, c.total_weighted, c.total_staked, c.funded, c.claimed, c.positions), (0, 0, 0, 0, 0, 0));
    // the vault is a token account of the mint, owned by the config account
    let v = e.data(&e.vault());
    assert_eq!(&v[0..32], e.mint.as_ref());
    assert_eq!(&v[32..64], config().as_ref());
    let v = e.vault();
    assert!(e.init_with(v).is_err(), "a second initialize must fail");
    let d = e.data(&config());
    assert_eq!((&d[104..136], d[136]), (t22().as_ref(), 6), "token program and decimals recorded");
}

#[test]
fn rewards_split_by_weighted_stake_and_late_stakers_get_only_later_funding() {
    let mut e = Env::new();
    e.init().unwrap();
    let funder = Keypair::new();
    e.svm.airdrop(&funder.pubkey(), 50 * SOL).unwrap();
    fails_with(e.fund(&funder, SOL), "NothingStaked");
    let (alice, a_ata) = e.user(1_000 * ONE);
    let (bob, b_ata) = e.user(1_000 * ONE);
    e.stake(&alice, &a_ata, 1_000 * ONE, 0, 1).unwrap(); // 7 days, 1x
    e.stake(&bob, &b_ata, 1_000 * ONE, 2, 1).unwrap(); // 90 days, 2.5x
    let pa = e.pos(&alice.pubkey(), 1).unwrap();
    assert_eq!((pa.owner, pa.amount, pa.tier, pa.weight_bps, pa.weighted), (alice.pubkey(), 1_000 * ONE, 0, 10_000, 1_000 * ONE as u128));
    assert_eq!(pa.unlock - pa.start, 7 * DAY);
    let pb = e.pos(&bob.pubkey(), 1).unwrap();
    assert_eq!((pb.weighted, pb.unlock - pb.start), (2_500 * ONE as u128, 90 * DAY));
    assert_eq!(e.tokens(&e.vault()), 2_000 * ONE);
    assert_eq!(e.tokens(&a_ata), 0);

    // 3.5 SOL over weights 1 : 2.5
    let before = e.lamports(&config());
    e.fund(&funder, 3_500_000_000).unwrap();
    assert_eq!(e.lamports(&config()) - before, 3_500_000_000);
    assert_eq!(e.claimable(&alice.pubkey(), 1), SOL);
    assert_eq!(e.claimable(&bob.pubkey(), 1), 2_500_000_000);

    // a late staker earns nothing from funding before them
    let (carol, c_ata) = e.user(500 * ONE);
    e.stake(&carol, &c_ata, 500 * ONE, 1, 7).unwrap(); // 30 days, 1.5x: weight 750
    assert_eq!(e.claimable(&carol.pubkey(), 7), 0);
    // 4.25 SOL more over weights 1000 : 2500 : 750
    e.fund(&funder, 4_250_000_000).unwrap();
    assert_eq!(e.claimable(&alice.pubkey(), 1), SOL + 1_000_000_000);
    assert_eq!(e.claimable(&bob.pubkey(), 1), 2_500_000_000 + 2_500_000_000);
    assert_eq!(e.claimable(&carol.pubkey(), 7), 750_000_000);

    // claims pay exactly the claimable SOL, once
    let a0 = e.lamports(&alice.pubkey());
    e.claim(&alice, 1).unwrap();
    assert_eq!(e.lamports(&alice.pubkey()) - a0 + 5_000, 2 * SOL, "the claim minus the transaction fee");
    assert_eq!(e.pos(&alice.pubkey(), 1).unwrap().claimed, 2 * SOL);
    assert_eq!(e.claimable(&alice.pubkey(), 1), 0);
    let a1 = e.lamports(&alice.pubkey());
    e.claim(&alice, 1).unwrap();
    assert_eq!(a1 - e.lamports(&alice.pubkey()), 5_000, "a second claim pays nothing");
    let c = e.cfg();
    assert_eq!((c.funded, c.claimed, c.positions, c.total_staked), (7_750_000_000, 2 * SOL, 3, 2_500 * ONE));
    assert_eq!(c.total_weighted, (1_000 + 2_500 + 750) * ONE as u128);
}

#[test]
#[ignore = "set CALM_STAKE_V1_SO to the previous binary and run with --include-ignored"]
fn upgrade_preserves_real_legacy_positions_and_claims() {
    let old = std::env::var("CALM_STAKE_V1_SO").unwrap();
    let new = std::env::var("CALM_STAKE_SO").unwrap();
    let mut e = Env::from_program(old);
    e.init().unwrap();
    let keep = e.lamports(&config());
    let (a, aa) = e.user(1_000 * ONE);
    let (b, ba) = e.user(500 * ONE);
    let (c, ca) = e.user(1_000 * ONE);
    let (funder, _) = e.user(0);
    e.stake(&a, &aa, 1_000 * ONE, 0, 1).unwrap();
    e.stake(&b, &ba, 500 * ONE, 1, 1).unwrap();
    e.fund(&funder, 1_750_000_000).unwrap();
    e.claim(&a, 1).unwrap();
    let before = e.data(&position(&a.pubkey(), 1));
    assert_eq!(Pos::read(&before).debt, SOL as u128);

    // Replace only the executable in this VM. The config, token accounts and
    // positions remain the original program's, including a partially paid pool.
    e.svm.add_program_from_file(pid(), new).unwrap();
    assert_eq!(e.data(&position(&a.pubkey(), 1)), before);
    e.claim(&a, 1).unwrap();
    assert_eq!(e.cfg().claimed, SOL);
    e.claim(&b, 1).unwrap();
    assert_eq!(e.cfg().claimed, 1_750_000_000);
    e.stake(&c, &ca, 1_000 * ONE, 0, 1).unwrap();
    assert_eq!(e.pos(&c.pubkey(), 1).unwrap().debt, ENTRY_TAG | PRECISION);
    e.fund(&funder, 2_750_000_000).unwrap();
    e.set_time(e.clock + 30 * DAY);
    for (user, ata, amount, due) in [
        (&a, &aa, 1_000 * ONE, SOL), (&b, &ba, 500 * ONE, 750_000_000), (&c, &ca, 1_000 * ONE, SOL),
    ] {
        let rent = e.lamports(&position(&user.pubkey(), 1));
        let balance = e.lamports(&user.pubkey());
        e.unstake(user, ata, 1).unwrap();
        assert_eq!(e.lamports(&user.pubkey()) - balance + 5_000, rent + due);
        assert_eq!(e.tokens(ata), amount);
    }
    assert_eq!((e.cfg().positions, e.cfg().claimed, e.lamports(&config())), (0, 4_500_000_000, keep));
}

#[test]
fn changing_membership_preserves_funding_and_fractional_carry() {
    let mut e = Env::new();
    e.init().unwrap();
    let (a, aa) = e.user(3 * ONE);
    let (b, ba) = e.user(2 * ONE);
    let (c, ca) = e.user(2 * ONE);
    let (funder, _) = e.user(0);
    e.stake(&a, &aa, 3 * ONE, 0, 1).unwrap();
    e.fund(&funder, SOL).unwrap();
    e.claim(&a, 1).unwrap();
    assert_eq!(e.cfg().claimed, SOL - 1);
    let entry = e.cfg().acc;
    for (user, ata) in [(&b, &ba), (&c, &ca)] {
        e.stake(user, ata, 2 * ONE, 0, 1).unwrap();
        assert_eq!(e.pos(&user.pubkey(), 1).unwrap().debt, ENTRY_TAG | entry);
        e.claim(user, 1).unwrap();
        assert_eq!(e.pos(&user.pubkey(), 1).unwrap().claimed, 0);
    }
    e.fund(&funder, 600_000_000).unwrap();
    // v1 rounded twice, allocating one lamport more than the total funding.
    for (user, expected) in [(&b, 171_428_571), (&c, 171_428_571), (&a, 1_257_142_857)] {
        e.claim(user, 1).unwrap();
        e.claim(user, 1).unwrap();
        assert_eq!(e.pos(&user.pubkey(), 1).unwrap().claimed, expected);
    }
    assert_eq!(e.cfg().claimed, 1_599_999_999);
    e.set_time(e.clock + 7 * DAY);
    for (user, ata, amount) in [(&a, &aa, 3 * ONE), (&b, &ba, 2 * ONE), (&c, &ca, 2 * ONE)] {
        e.unstake(user, ata, 1).unwrap();
        assert_eq!(e.tokens(ata), amount);
    }
    assert_eq!(e.cfg().positions, 0);
    assert_eq!(e.cfg().funded - e.cfg().claimed, 1);
}

#[test]
fn legacy_rounding_dust_cannot_block_an_unstake_in_either_order() {
    for legacy_last in [true, false] {
        let mut e = Env::new();
        e.init().unwrap();
        let keep = e.lamports(&config());
        let (a, aa) = e.user(3 * ONE);
        let (b, ba) = e.user(2 * ONE);
        let (c, ca) = e.user(2 * ONE);
        let (funder, _) = e.user(0);
        e.stake(&a, &aa, 3 * ONE, 0, 1).unwrap();
        e.fund(&funder, SOL).unwrap();
        for (user, ata) in [(&b, &ba), (&c, &ca)] {
            e.stake(user, ata, 2 * ONE, 0, 1).unwrap();
            e.legacy_at_entry(&user.pubkey(), 1);
        }
        e.fund(&funder, 600_000_000).unwrap();
        e.claim(&b, 1).unwrap();
        assert_eq!(e.pos(&b.pubkey(), 1).unwrap().claimed, 171_428_572);
        e.claim(&b, 1).unwrap();
        assert_eq!(e.cfg().claimed, 171_428_572);
        e.set_time(e.clock + 7 * DAY);
        e.unstake(&b, &ba, 1).unwrap();
        let mut order = [(&a, &aa), (&c, &ca)];
        if !legacy_last { order.reverse(); }
        for (user, ata) in order {
            e.unstake(user, ata, 1).unwrap();
        }
        let cfg = e.cfg();
        assert_eq!((cfg.positions, cfg.total_staked, cfg.total_weighted), (0, 0, 0));
        assert_eq!(cfg.claimed, cfg.funded);
        assert_eq!(e.lamports(&config()), keep);
        assert_eq!((e.tokens(&aa), e.tokens(&ba), e.tokens(&ca)), (3 * ONE, 2 * ONE, 2 * ONE));
    }
}

#[test]
fn large_accumulator_is_safe_for_new_and_existing_positions() {
    for legacy in [false, true] {
        let mut e = Env::new();
        e.init().unwrap();
        let (a, aa) = e.user(1);
        let (funder, _) = e.user(0);
        e.stake(&a, &aa, 1, 0, 1).unwrap();
        e.fund(&funder, SOL).unwrap();
        let limit = (u128::MAX / e.cfg().acc) as u64;
        let amount = if legacy { limit } else { 1_000_000 * ONE };
        let (b, ba) = e.user(amount);
        e.stake(&b, &ba, amount, 0, 1).unwrap();
        if legacy { e.legacy_at_entry(&b.pubkey(), 1); }
        e.fund(&funder, SOL).unwrap();
        assert!((amount as u128).checked_mul(e.cfg().acc).is_none());
        e.claim(&b, 1).unwrap();
        assert_eq!(e.pos(&b.pubkey(), 1).unwrap().claimed, SOL - 1);
        e.set_time(e.clock + 7 * DAY);
        e.unstake(&b, &ba, 1).unwrap();
        e.unstake(&a, &aa, 1).unwrap();
        assert_eq!(e.tokens(&ba), amount);
        assert_eq!(e.cfg().positions, 0);
    }
}

#[test]
fn locked_until_the_term_ends_then_unstake_pays_and_returns_everything() {
    let mut e = Env::new();
    e.init().unwrap();
    let (alice, a_ata) = e.user(300 * ONE);
    let (bob, b_ata) = e.user(100 * ONE);
    e.stake(&alice, &a_ata, 100 * ONE, 0, 1).unwrap();
    e.stake(&alice, &a_ata, 200 * ONE, 2, 2).unwrap();
    e.stake(&bob, &b_ata, 100 * ONE, 1, 1).unwrap();
    let funder = Keypair::new();
    e.svm.airdrop(&funder.pubkey(), 10 * SOL).unwrap();
    e.fund(&funder, SOL).unwrap();
    let start = e.clock;
    fails_with(e.unstake(&alice, &a_ata, 1), "Locked");
    e.set_time(start + 7 * DAY - 1);
    fails_with(e.unstake(&alice, &a_ata, 1), "Locked");
    e.set_time(start + 7 * DAY);
    let due = e.claimable(&alice.pubkey(), 1);
    let (l0, t0, rent) = (e.lamports(&alice.pubkey()), e.tokens(&a_ata), e.lamports(&position(&alice.pubkey(), 1)));
    e.unstake(&alice, &a_ata, 1).unwrap();
    assert_eq!(e.tokens(&a_ata) - t0, 100 * ONE, "the tokens come back");
    assert_eq!(e.lamports(&alice.pubkey()) - l0 + 5_000, due + rent, "the rewards and the position's rent come back");
    assert!(e.svm.get_account(&position(&alice.pubkey(), 1)).map_or(true, |a| a.lamports == 0), "the position is closed");
    assert!(e.unstake(&alice, &a_ata, 1).is_err(), "and cannot be unstaked twice");
    // the 90-day position is still locked
    fails_with(e.unstake(&alice, &a_ata, 2), "Locked");
    let c = e.cfg();
    assert_eq!((c.total_staked, c.positions), (300 * ONE, 2));
    assert_eq!(c.total_weighted, (500 + 150) * ONE as u128);
    assert_eq!(e.tokens(&e.vault()), c.total_staked, "the vault holds exactly what is staked");
    // funding after alice's first position left goes to the positions still staked: weights 500 : 150
    let (a2, b1) = (e.claimable(&alice.pubkey(), 2), e.claimable(&bob.pubkey(), 1));
    e.fund(&funder, 650_000_000).unwrap();
    assert_eq!(e.claimable(&alice.pubkey(), 2) - a2, 500_000_000);
    assert_eq!(e.claimable(&bob.pubkey(), 1) - b1, 150_000_000);
    // everything out at the end: the config account keeps only its rent (and at most a few lamports of rounding)
    e.set_time(start + 90 * DAY);
    e.unstake(&alice, &a_ata, 2).unwrap();
    e.unstake(&bob, &b_ata, 1).unwrap();
    let c = e.cfg();
    assert_eq!((c.total_staked, c.total_weighted, c.positions), (0, 0, 0));
    assert_eq!(e.tokens(&e.vault()), 0);
    assert!(c.funded - c.claimed <= 3, "rounding dust only: {} lamports", c.funded - c.claimed);
    assert_eq!(e.tokens(&a_ata), 300 * ONE);
    assert_eq!(e.tokens(&b_ata), 100 * ONE);
}

#[test]
fn nobody_else_can_claim_unstake_or_redirect() {
    let mut e = Env::new();
    e.init().unwrap();
    let (alice, a_ata) = e.user(100 * ONE);
    let (mallory, m_ata) = e.user(100 * ONE);
    e.stake(&alice, &a_ata, 100 * ONE, 0, 1).unwrap();
    let funder = Keypair::new();
    e.svm.airdrop(&funder.pubkey(), 10 * SOL).unwrap();
    e.fund(&funder, SOL).unwrap();
    e.set_time(e.clock + 8 * DAY);
    // mallory signs with alice's position
    let ix = Env::claim_ix(&mallory.pubkey(), position(&alice.pubkey(), 1));
    assert!(e.send(ix, &[&mallory]).is_err(), "claim of another's position");
    let ix = e.unstake_ix(&mallory.pubkey(), position(&alice.pubkey(), 1), &m_ata);
    assert!(e.send(ix, &[&mallory]).is_err(), "unstake of another's position into mallory's account");
    // alice's signature but mallory's token account as the destination
    let ix = e.unstake_ix(&alice.pubkey(), position(&alice.pubkey(), 1), &m_ata);
    assert!(e.send(ix, &[&alice]).is_err(), "unstake into someone else's token account");
    // a fake vault: mallory's own token account
    let ix = e.stake_ix(&mallory.pubkey(), &m_ata, 10 * ONE, 0, 1, m_ata, e.mint);
    assert!(e.send(ix, &[&mallory]).is_err(), "stake into a vault that is not the program's");
    // another mint
    let other = CreateMint::new(&mut e.svm, &mallory).decimals(6).token_program_id(&t22()).send().unwrap();
    let o_ata = CreateAssociatedTokenAccount::new(&mut e.svm, &mallory, &other).owner(&mallory.pubkey()).token_program_id(&t22()).send().unwrap();
    MintTo::new(&mut e.svm, &mallory, &other, &o_ata, 1_000 * ONE).token_program_id(&t22()).send().unwrap();
    let ix = e.stake_ix(&mallory.pubkey(), &o_ata, 1_000 * ONE, 2, 9, e.vault(), other);
    assert!(e.send(ix, &[&mallory]).is_err(), "stake of another mint");
    // bad arguments
    fails_with(e.stake(&mallory, &m_ata, 0, 0, 2), "ZeroAmount");
    fails_with(e.stake(&mallory, &m_ata, 10 * ONE, 3, 3), "BadTier");
    assert!(e.stake(&mallory, &m_ata, 1_000 * ONE, 0, 4).is_err(), "more than the account holds");
    // the same position id twice
    e.stake(&mallory, &m_ata, 10 * ONE, 0, 5).unwrap();
    assert!(e.stake(&mallory, &m_ata, 10 * ONE, 0, 5).is_err(), "a position id is used once");
    // alice's position and rewards are untouched
    let due = e.claimable(&alice.pubkey(), 1);
    assert_eq!(due, SOL);
    let t0 = e.tokens(&a_ata);
    e.unstake(&alice, &a_ata, 1).unwrap();
    assert_eq!(e.tokens(&a_ata) - t0, 100 * ONE);
}

#[test]
fn the_admin_sets_tiers_for_new_stakes_only_and_nobody_else_can() {
    let mut e = Env::new();
    e.init().unwrap();
    let (alice, a_ata) = e.user(200 * ONE);
    e.stake(&alice, &a_ata, 100 * ONE, 2, 1).unwrap();
    let (mallory, _) = e.user(0);
    fails_with(e.set_tiers(&mallory, [(1, 50_000); 3]), "ConstraintHasOne");
    let admin = e.admin.insecure_clone();
    fails_with(e.set_tiers(&admin, [(0, 10_000), (30, 15_000), (90, 25_000)]), "BadTier");
    fails_with(e.set_tiers(&admin, [(7, 9_999), (30, 15_000), (90, 25_000)]), "BadTier");
    fails_with(e.set_tiers(&admin, [(7, 10_000), (30, 15_000), (90, 50_001)]), "BadTier");
    e.set_tiers(&admin, [(14, 10_000), (60, 20_000), (180, 30_000)]).unwrap();
    assert_eq!(e.cfg().tiers, [(14, 10_000), (60, 20_000), (180, 30_000)]);
    let old = e.pos(&alice.pubkey(), 1).unwrap();
    assert_eq!((old.weight_bps, old.unlock - old.start), (25_000, 90 * DAY), "a position keeps its own terms");
    e.stake(&alice, &a_ata, 100 * ONE, 2, 2).unwrap();
    let new = e.pos(&alice.pubkey(), 2).unwrap();
    assert_eq!((new.weight_bps, new.unlock - new.start), (30_000, 180 * DAY));
}
