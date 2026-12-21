//! Jupiter AMM adapter for the calm pool.
//!
//! A quote runs `calm_core::swap`, the same function the on-chain program runs (and the one the
//! difftest compares with the Lean model), on the pool account Jupiter keeps current and the slot
//! from Jupiter's clock. So a quote is the program's answer for that slot. The fee is the active
//! genome's: a pending genome is never used by a swap; it takes effect only through the program's
//! separate `activate` instruction, after which the pool account Jupiter reads carries it.
//!
//! Interface: `jupiter-amm-interface` 0.7.0 from Jupiter's GitHub `main` (rev 70f56e0), the version
//! their `jupiter-amm-test-kit` targets. Until Jupiter integrates the program and names it in its
//! `Swap` enum, a swap is `Swap::Placeholder { data: Some(vec![dir]) }` (1 = A to B), and
//! `encode_swap` builds the program's own instruction data from it.
//!
//! The swap goes through the program's instruction 1, accounts in this order:
//! user (signer), pool, vault A, vault B, user source, user destination, SPL Token, and the
//! Token-2022 program when either mint belongs to it. The adapter reads both mints' owners for that.
use anyhow::{anyhow, bail, ensure, Context, Result};
use calm_core::{decode, swap, Dir, Pool, Sig, FEE_DEN};
use jupiter_amm_interface::{
    AccountProvider, Amm, AmmContext, AmmError, AmmLabel, ClockRef, KeyedAccount, Quote, QuoteParams, SingleProgramAmm, Swap,
    SwapAndAccountMetas, SwapMode, SwapParams, single_program_amm,
};
use solana_account::ReadableAccount;
use rust_decimal::Decimal;
use solana_instruction::AccountMeta;
use solana_pubkey::Pubkey;
use std::sync::atomic::Ordering;

pub const PROGRAM_ID: Pubkey = Pubkey::from_str_const("CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw");
pub const TOKEN_PROGRAM: Pubkey = Pubkey::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022: Pubkey = Pubkey::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

/// Pool account: size and tag (program/src/state.rs).
pub const POOL_SIZE: usize = 1360;
pub const DISCRIMINATOR: [u8; 8] = *b"CALMPL01";

/// What a quote needs from the pool account.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PoolView {
    pub generation: u32,
    pub mint_a: Pubkey,
    pub mint_b: Pubkey,
    pub vault_a: Pubkey,
    pub vault_b: Pubkey,
    pub pool: Pool,
    pub genome: [u8; 80],
}

fn u32_at(d: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(d[o..o + 4].try_into().unwrap())
}
fn u64_at(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn key_at(d: &[u8], o: usize) -> Pubkey {
    Pubkey::new_from_array(d[o..o + 32].try_into().unwrap())
}

/// Reads the pool account (layout in program/src/state.rs).
pub fn parse_pool(d: &[u8]) -> Result<PoolView> {
    ensure!(d.len() >= POOL_SIZE, "pool account is {} bytes, expected {POOL_SIZE}", d.len());
    ensure!(d[..8] == DISCRIMINATOR, "not an calm pool account");
    Ok(PoolView {
        generation: u32_at(d, 12),
        mint_a: key_at(d, 48),
        mint_b: key_at(d, 80),
        vault_a: key_at(d, 112),
        vault_b: key_at(d, 144),
        pool: Pool {
            ra: u64_at(d, 216),
            rb: u64_at(d, 224),
            supply: u64_at(d, 232),
            sig: Sig { vol: u32_at(d, 240), drift: u32_at(d, 244) as i32, anchor: u64_at(d, 248) },
        },
        genome: d[256..336].try_into().unwrap(),
    })
}

/// The program's own rule for a Token-2022 mint (`mint_allowed`, program/src/lib.rs): only
/// informational extensions (metadata and group pointers and their data), so a plain transfer
/// delivers exactly the amount sent and a quote needs no fee or hook. The program refuses other
/// mints when a pool opens, and extensions cannot be added to a mint later; the adapter checks
/// again so that it never prices a pool whose transfers it cannot model.
/// TLV layout: 82-byte base, padding to 165, account type 1 (mint) at 165, then u16 type, u16 length, data.
pub fn informational_only(d: &[u8]) -> bool {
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
            break;
        }
        if !(18..=23).contains(&t) || o + 4 + l > d.len() {
            return false;
        }
        o += 4 + l;
    }
    true
}

/// anyhow's error as the interface's.
fn amm_err(e: anyhow::Error) -> AmmError {
    AmmError::Custom(format!("{e:#}"))
}

/// The program's swap instruction data from a `Swap::Placeholder` this adapter returned: the
/// direction is its one data byte. Minimum out 0: the parity test asserts the exact amount out.
pub fn encode_swap(s: &Swap, in_amount: u64) -> Vec<u8> {
    match s {
        Swap::Placeholder { data: Some(d) } if d.len() == 1 && d[0] <= 1 => swap_data(in_amount, 0, d[0] == 1),
        other => panic!("not an calm swap: {other:?}"),
    }
}

/// The program's swap instruction data: tag 1, amount in, minimum out, direction (1 = A to B).
pub fn swap_data(amount_in: u64, min_out: u64, a_to_b: bool) -> Vec<u8> {
    let mut v = Vec::with_capacity(18);
    v.push(1);
    v.extend_from_slice(&amount_in.to_le_bytes());
    v.extend_from_slice(&min_out.to_le_bytes());
    v.push(a_to_b as u8);
    v
}

#[derive(Clone)]
pub struct CalmAmm {
    key: Pubkey,
    view: PoolView,
    clock: ClockRef,
    /// Token programs of mint A and mint B, once `update` has read the mints.
    progs: Option<(Pubkey, Pubkey)>,
}

impl CalmAmm {
    pub fn view(&self) -> &PoolView {
        &self.view
    }

    fn dir(&self, input: &Pubkey, output: &Pubkey) -> Result<Dir> {
        let v = &self.view;
        if *input == v.mint_a && *output == v.mint_b {
            Ok(Dir::AToB)
        } else if *input == v.mint_b && *output == v.mint_a {
            Ok(Dir::BToA)
        } else {
            bail!("this pool trades {} and {}", v.mint_a, v.mint_b)
        }
    }

    fn uses_token_2022(&self) -> bool {
        // before the mints are read, count the extra account so the length is never short
        self.progs.map_or(true, |(a, b)| a == TOKEN_2022 || b == TOKEN_2022)
    }
}

single_program_amm!(CalmAmm, PROGRAM_ID, "calm");

impl CalmAmm {
    fn update_from(&mut self, accounts: &impl AccountProvider) -> Result<()> {
        let pool = accounts.get(&self.key).ok_or_else(|| anyhow!("pool account {} missing", self.key))?;
        let view = parse_pool(pool.data())?;
        ensure!(view.mint_a == self.view.mint_a && view.mint_b == self.view.mint_b, "pool mints changed");
        let owner = |m: &Pubkey| -> Result<Pubkey> {
            let a = accounts.get(m).ok_or_else(|| anyhow!("mint {m} missing"))?;
            let o = *a.owner();
            ensure!(o == TOKEN_PROGRAM || o == TOKEN_2022, "mint {m} is not an SPL Token or Token-2022 mint");
            ensure!(o == TOKEN_PROGRAM || informational_only(a.data()), "mint {m} has a Token-2022 extension that changes transfers");
            Ok(o)
        };
        self.progs = Some((owner(&view.mint_a)?, owner(&view.mint_b)?));
        self.view = view;
        Ok(())
    }

    fn quote_inner(&self, q: &QuoteParams) -> Result<Quote> {
        ensure!(q.swap_mode == SwapMode::ExactIn, "calm quotes exact-in only");
        let dir = self.dir(&q.input_mint, &q.output_mint)?;
        let g = decode(&self.view.genome).context("pool genome does not decode")?;
        let now = self.clock.slot.load(Ordering::Relaxed);
        // the program's own check, minimum out 0: None is a swap the program would reject
        let r = swap(&g, &self.view.pool, dir, q.amount, 0, now).ok_or_else(|| anyhow!("the pool rejects this swap"))?;
        Ok(Quote {
            in_amount: q.amount,
            out_amount: r.out,
            fee_amount: r.fee_amt,
            fee_mint: q.input_mint,
            fee_pct: Decimal::from(r.fee) / Decimal::from(FEE_DEN),
        })
    }

    fn metas(&self, p: &SwapParams) -> Result<SwapAndAccountMetas> {
        let dir = self.dir(&p.source_mint, &p.destination_mint)?;
        let v = &self.view;
        let mut account_metas = vec![
            AccountMeta::new_readonly(p.token_transfer_authority, true),
            AccountMeta::new(self.key, false),
            AccountMeta::new(v.vault_a, false),
            AccountMeta::new(v.vault_b, false),
            AccountMeta::new(p.source_token_account, false),
            AccountMeta::new(p.destination_token_account, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM, false),
        ];
        ensure!(self.progs.is_some(), "update() has not read the mints yet");
        if self.uses_token_2022() {
            account_metas.push(AccountMeta::new_readonly(TOKEN_2022, false));
        }
        let data = vec![(dir == Dir::AToB) as u8];
        Ok(SwapAndAccountMetas { swap: Swap::Placeholder { data: Some(data) }, account_metas })
    }
}

impl Amm for CalmAmm {
    fn from_keyed_account(keyed_account: &KeyedAccount, amm_context: &AmmContext) -> Result<Self, AmmError> {
        if *keyed_account.account.owner() != PROGRAM_ID {
            return Err(AmmError::from("account is not owned by the calm program"));
        }
        Ok(Self {
            key: keyed_account.key,
            view: parse_pool(keyed_account.account.data()).map_err(amm_err)?,
            clock: amm_context.clock_ref.clone(),
            progs: None,
        })
    }

    fn label(&self) -> AmmLabel {
        Self::LABEL
    }

    fn program_id(&self) -> Pubkey {
        PROGRAM_ID
    }

    fn key(&self) -> Pubkey {
        self.key
    }

    fn get_reserve_mints(&self) -> Vec<Pubkey> {
        vec![self.view.mint_a, self.view.mint_b]
    }

    fn get_accounts_to_update(&self) -> Vec<Pubkey> {
        vec![self.key, self.view.mint_a, self.view.mint_b]
    }

    fn update(&mut self, account_provider: impl AccountProvider) -> Result<(), AmmError> {
        self.update_from(&account_provider).map_err(amm_err)
    }

    fn quote(&self, q: &QuoteParams) -> Result<Quote, AmmError> {
        self.quote_inner(q).map_err(amm_err)
    }

    fn get_swap_and_account_metas(&self, p: &SwapParams) -> Result<SwapAndAccountMetas, AmmError> {
        self.metas(p).map_err(amm_err)
    }

    fn get_accounts_len(&self) -> usize {
        7 + self.uses_token_2022() as usize
    }

    fn is_active(&self) -> bool {
        self.view.pool.ra > 0 && self.view.pool.rb > 0 && decode(&self.view.genome).is_some()
    }
}
