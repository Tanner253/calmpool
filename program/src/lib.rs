//! Eidos on-chain program.
//!
//! One fixed program: a constant-product pool for two SPL tokens (SPL Token or Token-2022, see
//! `mint_allowed`) whose fee is set by a 80-byte
//! genome stored in the pool account. Evolution never changes this code; it only proposes new
//! genomes, which the authority can activate after a timelock. All pool math and the genome
//! interpreter come from `calm-core`, the crate tied to the Lean model by differential tests.
//!
//! Instructions (first byte):
//!   0 InitPool        timelock u64, genome [80], cert [32]
//!   1 Swap            amount_in u64, min_out u64, a_to_b u8
//!   2 AddLiquidity    max_a u64, max_b u64, min_shares u64
//!   3 RemoveLiquidity shares u64, min_a u64, min_b u64
//!   4 ProposeGenome   genome [80], cert [32], next_pq_key [32]  (needs a valid WOTS+ signature, see `propose`)
//!   5 ActivateGenome
//!   6 CancelGenome
//!   7 PqInit          pq_key [32]                     (once per pool: the first one-time key's hash)
//!   8 PqWrite         offset u16, bytes               (stage a WOTS+ signature, 2,176 bytes, over a few transactions)
//!
//! Quantum-safe governance: a proposal needs, besides the Ed25519 authority, a WOTS+ one-time
//! signature (SHA-256, `calm_core::wots`) from the key whose hash the pool's PQ account holds. The
//! signed message commits the next key's hash, which replaces the old one, so each key signs once
//! and the chain of keys moves forward one per proposal. Lean: `proofs/Eidos/Gov.lean`.
#![allow(unexpected_cfgs)]

pub mod state;

use calm_core::{decode, gov, pool as math, wots, Dir};
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
    rent::Rent,
    sysvar::Sysvar,
};
use state::{History, PoolState, POOL_SIZE};

solana_program::declare_id!("CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw");

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process_instruction);

/// A log line built without `core::fmt`: same text as `msg!` with arguments, but it keeps the
/// formatting machinery out of the binary, which roughly halves the rent the deploy costs.
struct Line {
    buf: [u8; 160],
    len: usize,
}

impl Line {
    fn new(s: &str) -> Self {
        let mut l = Line { buf: [0; 160], len: 0 };
        l.s(s);
        l
    }
    fn push(&mut self, b: u8) {
        if self.len < self.buf.len() {
            self.buf[self.len] = b;
            self.len += 1;
        }
    }
    fn s(&mut self, s: &str) -> &mut Self {
        for &b in s.as_bytes() {
            self.push(b);
        }
        self
    }
    fn u(&mut self, mut v: u64) -> &mut Self {
        let mut t = [0u8; 20];
        let mut i = t.len();
        loop {
            i -= 1;
            t[i] = b'0' + (v % 10) as u8;
            v /= 10;
            if v == 0 {
                break;
            }
        }
        for k in i..t.len() {
            self.push(t[k]);
        }
        self
    }
    fn i(&mut self, v: i64) -> &mut Self {
        if v < 0 {
            self.push(b'-');
        }
        self.u(v.unsigned_abs())
    }
    fn log(&self) {
        // Only ASCII bytes are ever pushed, so the buffer is valid UTF-8.
        solana_program::log::sol_log(unsafe { core::str::from_utf8_unchecked(&self.buf[..self.len]) });
    }
}

pub const TOKEN_PROGRAM: Pubkey = solana_program::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022: Pubkey = solana_program::pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const SYSTEM_PROGRAM: Pubkey = solana_program::pubkey!("11111111111111111111111111111111");
pub const UPGRADEABLE_LOADER: Pubkey = solana_program::pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
const TOKEN_ACCOUNT_LEN: u64 = 165;
const MINT_LEN: u64 = 82;
pub const LP_DECIMALS: u8 = 9;

#[repr(u32)]
pub enum EidosError {
    BadInstruction = 6000,
    BadGenome,
    Unauthorized,
    Timelocked,
    NothingPending,
    SwapRejected,
    AddRejected,
    RemoveRejected,
    WrongAccount,
    BadTimelock,
    PqSignature,
    PqNotReady,
}
impl From<EidosError> for ProgramError {
    fn from(e: EidosError) -> Self {
        ProgramError::Custom(e as u32)
    }
}

fn rd_u64(d: &[u8], o: usize) -> Result<u64, ProgramError> {
    d.get(o..o + 8)
        .map(|s| u64::from_le_bytes(s.try_into().unwrap()))
        .ok_or_else(|| EidosError::BadInstruction.into())
}

pub fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (&tag, rest) = data.split_first().ok_or(EidosError::BadInstruction)?;
    match tag {
        0 => init_pool(program_id, accounts, rest),
        1 => swap(program_id, accounts, rest),
        2 => add_liquidity(program_id, accounts, rest),
        3 => remove_liquidity(program_id, accounts, rest),
        4 => propose(program_id, accounts, rest),
        5 => activate(program_id, accounts),
        6 => cancel(program_id, accounts),
        7 => pq_init(program_id, accounts, rest),
        8 => pq_write(program_id, accounts, rest),
        _ => Err(EidosError::BadInstruction.into()),
    }
}

// ---------- seeds ----------

pub fn pool_address(program_id: &Pubkey, mint_a: &Pubkey, mint_b: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"pool", mint_a.as_ref(), mint_b.as_ref()], program_id)
}
pub fn vault_address(program_id: &Pubkey, pool: &Pubkey, mint: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"vault", pool.as_ref(), mint.as_ref()], program_id)
}
pub fn lp_address(program_id: &Pubkey, pool: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"lp", pool.as_ref()], program_id)
}

// ---------- CPI helpers (SPL Token and System instructions encoded by hand) ----------

/// The rent-exempt minimum in integers. `Rent::minimum_balance` keeps a floating-point fallback,
/// which links a soft-float library into the program. The runtime's threshold is 2.0 today and
/// 1.0 under SIMD-0194; any other value is funded at 2x, which can only over-fund.
#[allow(deprecated)]
fn rent_exempt(space: u64) -> Result<u64, ProgramError> {
    let r = Rent::get()?;
    let mult = if r.exemption_threshold == 1.0f64.to_le_bytes() { 1 } else { 2 };
    Ok((128 + space) * r.lamports_per_byte * mult)
}

fn system_ix<'a>(accounts: Vec<AccountMeta>, data: Vec<u8>, infos: &[AccountInfo<'a>], seeds: &[&[u8]]) -> ProgramResult {
    let ix = Instruction { program_id: SYSTEM_PROGRAM, accounts, data };
    invoke_signed(&ix, infos, &[seeds])
}

/// Create a program-derived account. An address someone pre-funded (to block creation with
/// CreateAccount, which refuses an account that holds lamports) is adopted instead: topped up to
/// rent exemption, allocated and assigned, each signed by the PDA.
fn create_account<'a>(
    payer: &AccountInfo<'a>,
    new: &AccountInfo<'a>,
    space: u64,
    owner: &Pubkey,
    seeds: &[&[u8]],
) -> ProgramResult {
    let lamports = rent_exempt(space)?;
    let have = new.lamports();
    if have == 0 {
        let mut data = Vec::with_capacity(52);
        data.extend_from_slice(&0u32.to_le_bytes());
        data.extend_from_slice(&lamports.to_le_bytes());
        data.extend_from_slice(&space.to_le_bytes());
        data.extend_from_slice(owner.as_ref());
        return system_ix(vec![AccountMeta::new(*payer.key, true), AccountMeta::new(*new.key, true)], data, &[payer.clone(), new.clone()], seeds);
    }
    if new.owner != &SYSTEM_PROGRAM || new.data_len() != 0 {
        return Err(EidosError::WrongAccount.into());
    }
    if have < lamports {
        let mut data = 2u32.to_le_bytes().to_vec();
        data.extend_from_slice(&(lamports - have).to_le_bytes());
        let ix = Instruction { program_id: SYSTEM_PROGRAM, accounts: vec![AccountMeta::new(*payer.key, true), AccountMeta::new(*new.key, false)], data };
        invoke(&ix, &[payer.clone(), new.clone()])?;
    }
    let mut data = 8u32.to_le_bytes().to_vec();
    data.extend_from_slice(&space.to_le_bytes());
    system_ix(vec![AccountMeta::new(*new.key, true)], data, &[new.clone()], seeds)?;
    let mut data = 1u32.to_le_bytes().to_vec();
    data.extend_from_slice(owner.as_ref());
    system_ix(vec![AccountMeta::new(*new.key, true)], data, &[new.clone()], seeds)
}

/// The program's current upgrade authority, read from its ProgramData account
/// (bincode: u32 tag 3, u64 slot, Option<Pubkey>). None once the program is immutable.
fn upgrade_authority(program_id: &Pubkey, programdata: &AccountInfo) -> Result<Option<Pubkey>, ProgramError> {
    let (expected, _) = Pubkey::find_program_address(&[program_id.as_ref()], &UPGRADEABLE_LOADER);
    if programdata.key != &expected || programdata.owner != &UPGRADEABLE_LOADER {
        return Err(EidosError::WrongAccount.into());
    }
    let d = programdata.try_borrow_data()?;
    if d.len() < 45 || d[0..4] != 3u32.to_le_bytes() {
        return Err(EidosError::WrongAccount.into());
    }
    Ok(if d[12] == 1 { Some(Pubkey::new_from_array(d[13..45].try_into().unwrap())) } else { None })
}

/// Transfer between two token accounts of one pool token. `prog` is the token program that owns the
/// pool's vault for that token (see `prog_for`); the token program itself checks that both accounts
/// are its own and hold the same mint. Only plain Transfer is used: `mint_allowed` admits no
/// Token-2022 mint whose extensions (fees, hooks) would need TransferChecked.
fn token_transfer<'a>(
    prog: &AccountInfo<'a>,
    from: &AccountInfo<'a>,
    to: &AccountInfo<'a>,
    authority: &AccountInfo<'a>,
    amount: u64,
    signer_seeds: Option<&[&[u8]]>,
) -> ProgramResult {
    let mut data = vec![3u8];
    data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction {
        program_id: *prog.key,
        accounts: vec![
            AccountMeta::new(*from.key, false),
            AccountMeta::new(*to.key, false),
            AccountMeta::new_readonly(*authority.key, true),
        ],
        data,
    };
    let infos = [from.clone(), to.clone(), authority.clone(), prog.clone()];
    match signer_seeds {
        Some(s) => invoke_signed(&ix, &infos, &[s]),
        None => invoke(&ix, &infos),
    }
}

fn token_mint_to<'a>(mint: &AccountInfo<'a>, to: &AccountInfo<'a>, pool: &AccountInfo<'a>, amount: u64, seeds: &[&[u8]]) -> ProgramResult {
    let mut data = vec![7u8];
    data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction {
        program_id: TOKEN_PROGRAM,
        accounts: vec![AccountMeta::new(*mint.key, false), AccountMeta::new(*to.key, false), AccountMeta::new_readonly(*pool.key, true)],
        data,
    };
    invoke_signed(&ix, &[mint.clone(), to.clone(), pool.clone()], &[seeds])
}

fn token_burn<'a>(account: &AccountInfo<'a>, mint: &AccountInfo<'a>, owner: &AccountInfo<'a>, amount: u64) -> ProgramResult {
    let mut data = vec![8u8];
    data.extend_from_slice(&amount.to_le_bytes());
    let ix = Instruction {
        program_id: TOKEN_PROGRAM,
        accounts: vec![AccountMeta::new(*account.key, false), AccountMeta::new(*mint.key, false), AccountMeta::new_readonly(*owner.key, true)],
        data,
    };
    invoke(&ix, &[account.clone(), mint.clone(), owner.clone()])
}

fn token_init_account<'a>(prog: &AccountInfo<'a>, account: &AccountInfo<'a>, mint: &AccountInfo<'a>, owner: &Pubkey) -> ProgramResult {
    let mut data = vec![18u8];
    data.extend_from_slice(owner.as_ref());
    let ix = Instruction {
        program_id: *prog.key,
        accounts: vec![AccountMeta::new(*account.key, false), AccountMeta::new_readonly(*mint.key, false)],
        data,
    };
    invoke(&ix, &[account.clone(), mint.clone(), prog.clone()])
}

fn token_init_mint<'a>(mint: &AccountInfo<'a>, authority: &Pubkey, decimals: u8) -> ProgramResult {
    let mut data = vec![20u8, decimals];
    data.extend_from_slice(authority.as_ref());
    data.push(0); // no freeze authority
    let ix = Instruction { program_id: TOKEN_PROGRAM, accounts: vec![AccountMeta::new(*mint.key, false)], data };
    invoke(&ix, &[mint.clone()])
}

// ---------- account checks ----------

/// A mint a pool may hold. Any SPL Token mint, as before. A Token-2022 mint only when its extensions
/// are all informational (metadata and group pointers and their data: what pump.fun coins carry).
/// Everything else is refused, because it could take or block the pool's tokens or change what a
/// transfer delivers: transfer fees, transfer hooks, a permanent delegate, pausing, a default
/// frozen state, non-transferable or confidential balances, interest or scaled amounts, a close
/// authority. TLV layout: 82-byte base, padding to 165, account type 1 (mint) at 165, then entries
/// of u16 type, u16 length, data.
fn mint_allowed(mint: &AccountInfo) -> bool {
    if mint.owner == &TOKEN_PROGRAM {
        return true;
    }
    if mint.owner != &TOKEN_2022 {
        return false;
    }
    let d = match mint.try_borrow_data() {
        Ok(d) => d,
        Err(_) => return false,
    };
    if d.len() == 82 {
        return true;
    }
    if d.len() < 166 || d[165] != 1 {
        return false;
    }
    let mut o = 166;
    while o + 4 <= d.len() {
        let t = u16::from_le_bytes([d[o], d[o + 1]]);
        let l = u16::from_le_bytes([d[o + 2], d[o + 3]]) as usize;
        if t == 0 {
            break; // unused space after the last entry
        }
        // 18 MetadataPointer, 19 TokenMetadata, 20 GroupPointer, 21 TokenGroup,
        // 22 GroupMemberPointer, 23 TokenGroupMember
        if !(18..=23).contains(&t) || o + 4 + l > d.len() {
            return false;
        }
        o += 4 + l;
    }
    true
}

/// The token program account to use for a pool token: the owner of the pool's vault for it. The
/// vault's address is checked against the pool first, and a token account's owner never changes,
/// so this is the program the pool was opened with. `progs` holds the accounts the caller passed:
/// the SPL Token program, and the Token-2022 program when one side uses it.
fn prog_for<'a, 'b>(vault: &AccountInfo<'a>, progs: &'b [Option<&'b AccountInfo<'a>>; 2]) -> Result<&'b AccountInfo<'a>, ProgramError> {
    progs.iter().flatten().find(|p| p.key == vault.owner).copied().ok_or_else(|| EidosError::WrongAccount.into())
}

/// The optional last account: the Token-2022 program, needed only by pools with a Token-2022 side.
fn token_2022<'a, 'b>(it: &mut core::slice::Iter<'b, AccountInfo<'a>>) -> Result<Option<&'b AccountInfo<'a>>, ProgramError> {
    match it.next() {
        None => Ok(None),
        Some(a) => {
            expect_key(a, &TOKEN_2022)?;
            Ok(Some(a))
        }
    }
}

fn load_pool(program_id: &Pubkey, pool: &AccountInfo) -> Result<PoolState, ProgramError> {
    if pool.owner != program_id || !pool.is_writable {
        return Err(EidosError::WrongAccount.into());
    }
    PoolState::load(&pool.try_borrow_data()?)
}

fn expect_key(a: &AccountInfo, k: &Pubkey) -> ProgramResult {
    if a.key != k {
        return Err(EidosError::WrongAccount.into());
    }
    Ok(())
}

fn slot() -> Result<u64, ProgramError> {
    Ok(Clock::get()?.slot)
}

// ---------- instructions ----------

/// InitPool: opens the pool for a mint pair. The genome authority it names is stored in the pool
/// and is the only key that can propose or activate a new fee policy.
/// Accounts: creator (signer, payer; must be the program's upgrade authority), genome authority,
/// pool, mint_a, mint_b, vault_a, vault_b, lp_mint, token program, system program, program data,
/// and the Token-2022 program when either mint is a Token-2022 mint. Each vault is created under its
/// mint's token program; the pool-share mint is always an SPL Token mint.
/// Only the upgrade authority can open a pool, so nobody can claim the address for a mint pair
/// first; once the program is made immutable no new pool can be opened.
fn init_pool(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let creator = next_account_info(it)?;
    let authority = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let mint_a = next_account_info(it)?;
    let mint_b = next_account_info(it)?;
    let vault_a = next_account_info(it)?;
    let vault_b = next_account_info(it)?;
    let lp_mint = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let system = next_account_info(it)?;
    let programdata = next_account_info(it)?;
    let t22 = token_2022(it)?;
    expect_key(token_program, &TOKEN_PROGRAM)?;
    expect_key(system, &SYSTEM_PROGRAM)?;
    if !creator.is_signer || upgrade_authority(program_id, programdata)? != Some(*creator.key) {
        return Err(EidosError::Unauthorized.into());
    }
    if d.len() != 8 + 80 + 32 {
        return Err(EidosError::BadInstruction.into());
    }
    let timelock = rd_u64(d, 0)?;
    let genome: [u8; 80] = d[8..88].try_into().unwrap();
    let cert: [u8; 32] = d[88..120].try_into().unwrap();
    if timelock == 0 {
        return Err(EidosError::BadTimelock.into());
    }
    if decode(&genome).is_none() {
        return Err(EidosError::BadGenome.into());
    }
    if !mint_allowed(mint_a) || !mint_allowed(mint_b) || mint_a.key == mint_b.key {
        return Err(EidosError::WrongAccount.into());
    }
    let progs = [Some(token_program), t22];
    let prog_a = prog_for(mint_a, &progs)?;
    let prog_b = prog_for(mint_b, &progs)?;
    let (pool_key, bump) = pool_address(program_id, mint_a.key, mint_b.key);
    let (va_key, va_bump) = vault_address(program_id, &pool_key, mint_a.key);
    let (vb_key, vb_bump) = vault_address(program_id, &pool_key, mint_b.key);
    let (lp_key, lp_bump) = lp_address(program_id, &pool_key);
    expect_key(pool, &pool_key)?;
    expect_key(vault_a, &va_key)?;
    expect_key(vault_b, &vb_key)?;
    expect_key(lp_mint, &lp_key)?;

    create_account(creator, pool, POOL_SIZE as u64, program_id, &[b"pool", mint_a.key.as_ref(), mint_b.key.as_ref(), &[bump]])?;
    create_account(creator, vault_a, TOKEN_ACCOUNT_LEN, prog_a.key, &[b"vault", pool_key.as_ref(), mint_a.key.as_ref(), &[va_bump]])?;
    token_init_account(prog_a, vault_a, mint_a, &pool_key)?;
    create_account(creator, vault_b, TOKEN_ACCOUNT_LEN, prog_b.key, &[b"vault", pool_key.as_ref(), mint_b.key.as_ref(), &[vb_bump]])?;
    token_init_account(prog_b, vault_b, mint_b, &pool_key)?;
    create_account(creator, lp_mint, MINT_LEN, &TOKEN_PROGRAM, &[b"lp", pool_key.as_ref(), &[lp_bump]])?;
    token_init_mint(lp_mint, &pool_key, LP_DECIMALS)?;

    let now = slot()?;
    let st = PoolState::new(
        bump, va_bump, vb_bump, lp_bump, *authority.key, *mint_a.key, *mint_b.key, va_key, vb_key, lp_key, timelock, genome,
        cert, now,
    );
    st.store(&mut pool.try_borrow_mut_data()?)?;
    Line::new("calm:init rule=0 timelock=").u(timelock as u64).log();
    Ok(())
}

/// Accounts: user (signer), pool, vault_a, vault_b, user_source, user_destination, token program,
/// and the Token-2022 program when either side of the pool is a Token-2022 mint.
fn swap(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let user = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let vault_a = next_account_info(it)?;
    let vault_b = next_account_info(it)?;
    let user_src = next_account_info(it)?;
    let user_dst = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let t22 = token_2022(it)?;
    expect_key(token_program, &TOKEN_PROGRAM)?;
    let progs = [Some(token_program), t22];
    let amount_in = rd_u64(d, 0)?;
    let min_out = rd_u64(d, 8)?;
    let dir = match d.get(16) {
        Some(1) => Dir::AToB,
        Some(0) => Dir::BToA,
        _ => return Err(EidosError::BadInstruction.into()),
    };
    let mut st = load_pool(program_id, pool)?;
    expect_key(vault_a, &st.vault_a)?;
    expect_key(vault_b, &st.vault_b)?;
    let g = decode(&st.genome).ok_or(EidosError::BadGenome)?;
    let now = slot()?;
    let r = math::swap(&g, &st.pool, dir, amount_in, min_out, now).ok_or(EidosError::SwapRejected)?;
    let (vin, vout) = match dir {
        Dir::AToB => (vault_a, vault_b),
        Dir::BToA => (vault_b, vault_a),
    };
    token_transfer(prog_for(vin, &progs)?, user_src, vin, user, amount_in, None)?;
    let seeds: &[&[u8]] = &[b"pool", st.mint_a.as_ref(), st.mint_b.as_ref(), &[st.bump]];
    token_transfer(prog_for(vout, &progs)?, vout, user_dst, pool, r.out, Some(seeds))?;
    st.pool = r.pool;
    st.record_swap(dir, amount_in, r.fee_amt);
    st.store(&mut pool.try_borrow_mut_data()?)?;
    Line::new("calm:swap dir=").s(if matches!(dir, Dir::AToB) { "a2b" } else { "b2a" }).s(" in=").u(amount_in).s(" out=").u(r.out)
        .s(" fee_ppm=").u(r.fee as u64).s(" vol=").u(r.pool.sig.vol as u64).s(" drift=").i(r.pool.sig.drift as i64).log();
    Ok(())
}

/// Accounts: user (signer), pool, vault_a, vault_b, lp_mint, user_a, user_b, user_lp, token program,
/// and the Token-2022 program when either side of the pool is a Token-2022 mint.
fn add_liquidity(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let user = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let vault_a = next_account_info(it)?;
    let vault_b = next_account_info(it)?;
    let lp_mint = next_account_info(it)?;
    let user_a = next_account_info(it)?;
    let user_b = next_account_info(it)?;
    let user_lp = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let t22 = token_2022(it)?;
    expect_key(token_program, &TOKEN_PROGRAM)?;
    let progs = [Some(token_program), t22];
    let (max_a, max_b, min_sh) = (rd_u64(d, 0)?, rd_u64(d, 8)?, rd_u64(d, 16)?);
    let mut st = load_pool(program_id, pool)?;
    expect_key(vault_a, &st.vault_a)?;
    expect_key(vault_b, &st.vault_b)?;
    expect_key(lp_mint, &st.lp_mint)?;
    let r = math::add_liquidity(&st.pool, max_a, max_b, min_sh).ok_or(EidosError::AddRejected)?;
    token_transfer(prog_for(vault_a, &progs)?, user_a, vault_a, user, r.a_in, None)?;
    token_transfer(prog_for(vault_b, &progs)?, user_b, vault_b, user, r.b_in, None)?;
    let seeds: &[&[u8]] = &[b"pool", st.mint_a.as_ref(), st.mint_b.as_ref(), &[st.bump]];
    token_mint_to(lp_mint, user_lp, pool, r.shares, seeds)?;
    st.pool = r.pool;
    st.store(&mut pool.try_borrow_mut_data()?)?;
    Line::new("calm:add a=").u(r.a_in).s(" b=").u(r.b_in).s(" shares=").u(r.shares).log();
    Ok(())
}

/// Accounts: user (signer), pool, vault_a, vault_b, lp_mint, user_a, user_b, user_lp, token program,
/// and the Token-2022 program when either side of the pool is a Token-2022 mint.
fn remove_liquidity(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let user = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let vault_a = next_account_info(it)?;
    let vault_b = next_account_info(it)?;
    let lp_mint = next_account_info(it)?;
    let user_a = next_account_info(it)?;
    let user_b = next_account_info(it)?;
    let user_lp = next_account_info(it)?;
    let token_program = next_account_info(it)?;
    let t22 = token_2022(it)?;
    expect_key(token_program, &TOKEN_PROGRAM)?;
    let progs = [Some(token_program), t22];
    let (shares, min_a, min_b) = (rd_u64(d, 0)?, rd_u64(d, 8)?, rd_u64(d, 16)?);
    let mut st = load_pool(program_id, pool)?;
    expect_key(vault_a, &st.vault_a)?;
    expect_key(vault_b, &st.vault_b)?;
    expect_key(lp_mint, &st.lp_mint)?;
    let r = math::remove_liquidity(&st.pool, shares, min_a, min_b).ok_or(EidosError::RemoveRejected)?;
    token_burn(user_lp, lp_mint, user, shares)?;
    let seeds: &[&[u8]] = &[b"pool", st.mint_a.as_ref(), st.mint_b.as_ref(), &[st.bump]];
    if r.a_out > 0 {
        token_transfer(prog_for(vault_a, &progs)?, vault_a, user_a, pool, r.a_out, Some(seeds))?;
    }
    if r.b_out > 0 {
        token_transfer(prog_for(vault_b, &progs)?, vault_b, user_b, pool, r.b_out, Some(seeds))?;
    }
    st.pool = r.pool;
    st.store(&mut pool.try_borrow_mut_data()?)?;
    Line::new("calm:remove shares=").u(shares).s(" a=").u(r.a_out).s(" b=").u(r.b_out).log();
    Ok(())
}

fn signer_of<'a>(a: &'a AccountInfo) -> Option<&'a Pubkey> {
    if a.is_signer {
        Some(a.key)
    } else {
        None
    }
}

/// The pool's post-quantum account: a PDA ["pq", pool].
///   0 8 "CALMPQ01"   8 1 bump   12 4 keys used (u32)   16 32 current one-time key hash
///  56 2176 staging buffer for the next WOTS+ signature (seed ‖ 67 × 32)
pub const PQ_DISCRIMINATOR: [u8; 8] = *b"CALMPQ01";
pub const PQ_BUF: usize = 56;
pub const PQ_SIZE: usize = PQ_BUF + wots::SIG_LEN;

pub fn pq_address(program_id: &Pubkey, pool: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"pq", pool.as_ref()], program_id)
}

/// The SHA-256 syscall, for `calm_core::wots`.
struct Syscall;
impl wots::Hasher for Syscall {
    fn hashv(parts: &[&[u8]]) -> [u8; 32] {
        solana_program::hash::hashv(parts).to_bytes()
    }
}

/// The pool's PQ account, checked: the right address, ours, initialized.
fn load_pq<'a>(program_id: &Pubkey, pool: &AccountInfo, pq: &'a AccountInfo) -> Result<(), ProgramError> {
    if pq.owner != program_id || !pq.is_writable {
        return Err(EidosError::WrongAccount.into());
    }
    let d = pq.try_borrow_data()?;
    if d.len() != PQ_SIZE || d[..8] != PQ_DISCRIMINATOR {
        return Err(EidosError::PqNotReady.into());
    }
    // the address from its stored bump (cheaper than searching for it again)
    let addr = Pubkey::create_program_address(&[b"pq", pool.key.as_ref(), &[d[8]]], program_id).map_err(|_| EidosError::WrongAccount)?;
    if pq.key != &addr {
        return Err(EidosError::WrongAccount.into());
    }
    Ok(())
}

/// Accounts: authority (signer, pays), pool, pq account (writable), system program.
/// Once per pool: creates the PQ account holding the first one-time key's hash. Ed25519 alone sets it,
/// and only while there is none; from then on every proposal needs the chain of one-time keys.
fn pq_init(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let pq = next_account_info(it)?;
    let sys = next_account_info(it)?;
    let st = load_pool(program_id, pool)?;
    expect_key(sys, &SYSTEM_PROGRAM)?;
    if signer_of(authority) != Some(&st.authority) {
        return Err(EidosError::Unauthorized.into());
    }
    let key: [u8; 32] = d.try_into().map_err(|_| EidosError::BadInstruction)?;
    if key == [0u8; 32] {
        return Err(EidosError::BadInstruction.into());
    }
    let (addr, bump) = pq_address(program_id, pool.key);
    expect_key(pq, &addr)?;
    if pq.owner == program_id {
        return Err(EidosError::WrongAccount.into()); // already set up: never again
    }
    create_account(authority, pq, PQ_SIZE as u64, program_id, &[b"pq", pool.key.as_ref(), &[bump]])?;
    let mut data = pq.try_borrow_mut_data()?;
    data[..8].copy_from_slice(&PQ_DISCRIMINATOR);
    data[8] = bump;
    data[16..48].copy_from_slice(&key);
    msg!("calm:pq-init");
    Ok(())
}

/// Accounts: authority (signer), pool, pq account. Writes `bytes` at `offset` in the staging buffer.
fn pq_write(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let pq = next_account_info(it)?;
    let st = load_pool(program_id, pool)?;
    if signer_of(authority) != Some(&st.authority) {
        return Err(EidosError::Unauthorized.into());
    }
    load_pq(program_id, pool, pq)?;
    if d.len() < 2 {
        return Err(EidosError::BadInstruction.into());
    }
    let off = u16::from_le_bytes([d[0], d[1]]) as usize;
    let bytes = &d[2..];
    if off + bytes.len() > wots::SIG_LEN {
        return Err(EidosError::BadInstruction.into());
    }
    pq.try_borrow_mut_data()?[PQ_BUF + off..PQ_BUF + off + bytes.len()].copy_from_slice(bytes);
    Ok(())
}

/// Accounts: authority (signer), pool, pq account (writable).
/// Data: genome [80], cert [32], the next one-time key's hash [32]. The staged signature must be a
/// valid WOTS+ signature, under the key the PQ account holds, of `wots::proposal_message` (this program,
/// this pool, the next generation, the genome, the certificate hash, the next key). Then the next key
/// replaces the used one and the buffer is cleared.
fn propose(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let pq = next_account_info(it)?;
    let mut st = load_pool(program_id, pool)?;
    if d.len() != 80 + 32 + 32 {
        return Err(EidosError::BadInstruction.into());
    }
    if signer_of(authority) != Some(&st.authority) {
        return Err(EidosError::Unauthorized.into());
    }
    load_pq(program_id, pool, pq)?;
    let now = slot()?;
    let eta = {
        let mut data = pq.try_borrow_mut_data()?;
        let key: [u8; 32] = data[16..48].try_into().unwrap();
        let eta = gov::propose_pq::<_, Syscall>(
            &st.authority, signer_of(authority), now, st.timelock, &d[..80], &d[80..112], &d[112..144],
            Some(&key), &mut data[PQ_BUF..PQ_SIZE], &program_id.to_bytes(), &pool.key.to_bytes(), st.generation,
        )
        .ok_or(EidosError::PqSignature)?;
        // the next key replaces the used one; the buffer (now the chain ends) is cleared
        let used = u32::from_le_bytes(data[12..16].try_into().unwrap()).saturating_add(1);
        data[12..16].copy_from_slice(&used.to_le_bytes());
        data[16..48].copy_from_slice(&d[112..144]);
        data[PQ_BUF..PQ_SIZE].fill(0);
        eta
    };
    st.pending = Some(state::Pending {
        genome: d[..80].try_into().unwrap(),
        cert: d[80..112].try_into().unwrap(),
        eta,
        proposed: now,
    });
    st.store(&mut pool.try_borrow_mut_data()?)?;
    Line::new("calm:propose rule=").u(st.generation as u64 + 1).s(" eta=").u(eta).log();
    Ok(())
}

/// Accounts: authority (signer), pool.
fn activate(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let mut st = load_pool(program_id, pool)?;
    let now = slot()?;
    let p = st.pending.ok_or(EidosError::NothingPending)?;
    if !gov::may_activate(&st.authority, signer_of(authority), now, Some(p.eta)) {
        return Err(if signer_of(authority) != Some(&st.authority) { EidosError::Unauthorized } else { EidosError::Timelocked }.into());
    }
    st.genome = p.genome;
    st.cert = p.cert;
    st.generation += 1;
    st.active_since = now;
    st.pending = None;
    st.history.push(History { generation: st.generation, slot: now, cert: p.cert });
    st.store(&mut pool.try_borrow_mut_data()?)?;
    Line::new("calm:activate rule=").u(st.generation as u64).log();
    Ok(())
}

/// Accounts: authority (signer), pool.
fn cancel(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?;
    let pool = next_account_info(it)?;
    let mut st = load_pool(program_id, pool)?;
    if !gov::may_cancel(&st.authority, signer_of(authority), st.pending.is_some()) {
        return Err(EidosError::Unauthorized.into());
    }
    st.pending = None;
    st.store(&mut pool.try_borrow_mut_data()?)?;
    msg!("calm:cancel");
    Ok(())
}
