//! calm-stake: lock $calm for a fixed term, earn a share of the SOL anyone funds.
//!
//! - `stake(amount, tier, id)`: tokens move into the program's vault; the position's weight (1x, 1.5x,
//!   2.5x by default, for 7, 14 and 30 days) and unlock time are fixed when it is made.
//! - `fund(lamports)`: anyone deposits SOL rewards; they are shared at once over every staked position
//!   by weighted stake (a reward-per-share accumulator, 1e18 precision).
//! - `claim()`: a staker pulls their SOL. `unstake()`: after the unlock time only (no early exit in
//!   v1); it pays what is claimable, returns the tokens and closes the position.
//! - `initialize()`: once, and only by the program's upgrade authority, who becomes the admin.
//! - The admin can only change the tier table, for new stakes, and hand the admin role on. No
//!   instruction moves staked tokens or reward SOL anywhere but to a position's owner.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{invoke, invoke_signed};
use anchor_lang::system_program;

declare_id!("stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr");

/// reward-per-share precision
pub const PRECISION: u128 = 1_000_000_000_000_000_000;
/// The high bit distinguishes an immutable entry accumulator from a v1 whole-lamport debt.
/// v1 debt was at most u128::MAX / PRECISION. The accumulator can grow by at most
/// funded_total * PRECISION, since each nonempty pool has at least one unit of weight.
pub const ENTRY_TAG: u128 = 1u128 << 127;
const _: () = assert!((u64::MAX as u128) * PRECISION < ENTRY_TAG);
pub const BPS: u128 = 10_000;
pub const TIERS: usize = 3;
pub const CONFIG_SEED: &[u8] = b"config";
pub const VAULT_SEED: &[u8] = b"vault";
pub const POSITION_SEED: &[u8] = b"position";
/// the token programs a mint may belong to (SPL Token, Token-2022) and the associated token program
pub const TOKEN: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const ATA: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
/// the loader that owns this program's ProgramData account
pub const UPGRADEABLE_LOADER: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
/// the longest lock any tier can have. set_tiers enforces it, so no admin can offer a longer one.
pub const MAX_DAYS: u32 = 30;
/// the default tier table: 7, 14 and 30 days at 1x, 1.5x and 2.5x
pub const DEFAULT_TIERS: [Tier; TIERS] = [
    Tier { days: 7, weight_bps: 10_000 },
    Tier { days: 14, weight_bps: 15_000 },
    Tier { days: 30, weight_bps: 25_000 },
];

#[program]
pub mod calm_stake {
    use super::*;

    /// One config per program: the staked mint, its vault (the config account's associated token account,
    /// created by the client in the same transaction), the admin and the tier table. Only the program's
    /// upgrade authority may call it, so nobody can take a new deployment first with a mint of their own.
    /// A program made immutable before this call can never be initialized.
    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let authority = upgrade_authority(&ctx.accounts.program_data)?;
        require!(authority == Some(ctx.accounts.admin.key()), StakeError::NotUpgradeAuthority);
        let tp = ctx.accounts.token_program.key();
        require!(tp == TOKEN || tp == TOKEN_2022, StakeError::BadTokenAccount);
        let decimals = read_mint(&ctx.accounts.mint, &tp)?;
        let config = ctx.accounts.config.key();
        let mint = ctx.accounts.mint.key();
        let (ata, _) = Pubkey::find_program_address(&[config.as_ref(), tp.as_ref(), mint.as_ref()], &ATA);
        require!(ctx.accounts.vault.key() == ata, StakeError::BadTokenAccount);
        let v = read_token(&ctx.accounts.vault, &tp)?;
        require!(v.mint == mint && v.owner == config, StakeError::BadTokenAccount);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.mint = mint;
        c.vault = ata;
        c.token_program = tp;
        c.decimals = decimals;
        c.bump = ctx.bumps.config;
        c.tiers = DEFAULT_TIERS;
        c.acc_reward_per_share = 0;
        c.total_weighted = 0;
        c.total_staked = 0;
        c.funded_total = 0;
        c.claimed_total = 0;
        c.positions = 0;
        emit!(Initialized { admin: c.admin, mint: c.mint, vault: c.vault });
        Ok(())
    }

    /// Lock `amount` (base units) for the tier's term. `id` is the owner's own number for this position.
    pub fn stake(ctx: Context<Stake>, amount: u64, tier: u8, id: u64) -> Result<()> {
        require!(amount > 0, StakeError::ZeroAmount);
        let t = *ctx.accounts.config.tiers.get(tier as usize).ok_or(StakeError::BadTier)?;
        require!(t.days > 0, StakeError::BadTier);
        let (tp, mint, vault) = (ctx.accounts.config.token_program, ctx.accounts.config.mint, ctx.accounts.config.vault);
        check_accounts(&ctx.accounts.token_program, &tp, &ctx.accounts.mint, &mint, &ctx.accounts.vault, &vault)?;
        let src = read_token(&ctx.accounts.owner_tokens, &tp)?;
        require!(src.mint == mint && src.owner == ctx.accounts.owner.key(), StakeError::BadTokenAccount);
        // the amount the vault actually received (a mint that takes a transfer fee delivers less)
        let before = read_token(&ctx.accounts.vault, &tp)?.amount;
        transfer_checked(
            &ctx.accounts.token_program, &ctx.accounts.owner_tokens, &ctx.accounts.mint, &ctx.accounts.vault,
            &ctx.accounts.owner.to_account_info(), amount, ctx.accounts.config.decimals, None,
        )?;
        let received = read_token(&ctx.accounts.vault, &tp)?.amount.checked_sub(before).ok_or(StakeError::Math)?;
        require!(received > 0, StakeError::ZeroAmount);

        let now = Clock::get()?.unix_timestamp;
        let c = &mut ctx.accounts.config;
        let weighted = (received as u128).checked_mul(t.weight_bps as u128).ok_or(StakeError::Math)? / BPS;
        require!(weighted > 0, StakeError::ZeroAmount);
        let p = &mut ctx.accounts.position;
        p.owner = ctx.accounts.owner.key();
        p.id = id;
        p.amount = received;
        p.tier = tier;
        p.weight_bps = t.weight_bps;
        p.weighted = weighted;
        p.start = now;
        p.unlock = now.checked_add(t.days as i64 * 86_400).ok_or(StakeError::Math)?;
        // Snapshot before multiplying. Rounding the entry balance down used to give
        // new positions a fraction of the SOL deposited before they joined.
        p.reward_debt = ENTRY_TAG | c.acc_reward_per_share;
        p.claimed = 0;
        p.bump = ctx.bumps.position;
        c.total_weighted = c.total_weighted.checked_add(weighted).ok_or(StakeError::Math)?;
        c.total_staked = c.total_staked.checked_add(received).ok_or(StakeError::Math)?;
        c.positions = c.positions.checked_add(1).ok_or(StakeError::Math)?;
        emit!(Staked { owner: p.owner, position: p.key(), id, amount: received, tier, weight_bps: t.weight_bps, unlock: p.unlock });
        Ok(())
    }

    /// Anyone adds SOL rewards, shared at once over every position by weighted stake.
    pub fn fund(ctx: Context<Fund>, lamports: u64) -> Result<()> {
        require!(lamports > 0, StakeError::ZeroAmount);
        let c = &ctx.accounts.config;
        require!(c.total_weighted > 0, StakeError::NothingStaked);
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                system_program::Transfer { from: ctx.accounts.funder.to_account_info(), to: ctx.accounts.config.to_account_info() },
            ),
            lamports,
        )?;
        let c = &mut ctx.accounts.config;
        let add = (lamports as u128).checked_mul(PRECISION).ok_or(StakeError::Math)? / c.total_weighted;
        c.acc_reward_per_share = c.acc_reward_per_share.checked_add(add).ok_or(StakeError::Math)?;
        c.funded_total = c.funded_total.checked_add(lamports).ok_or(StakeError::Math)?;
        emit!(Funded { funder: ctx.accounts.funder.key(), lamports, total_weighted: c.total_weighted, funded_total: c.funded_total });
        Ok(())
    }

    /// The owner pulls their position's SOL.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let paid = pay(&mut ctx.accounts.config, &mut ctx.accounts.position, &ctx.accounts.owner.to_account_info())?;
        emit!(Claimed { owner: ctx.accounts.owner.key(), position: ctx.accounts.position.key(), lamports: paid });
        Ok(())
    }

    /// After the unlock time: pays what is claimable, returns the tokens, closes the position.
    pub fn unstake(ctx: Context<Unstake>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(now >= ctx.accounts.position.unlock, StakeError::Locked);
        // the tokens first: a CPI must not follow a direct lamport move (the SOL is paid after it)
        let amount = ctx.accounts.position.amount;
        let (tp, mint, vault) = (ctx.accounts.config.token_program, ctx.accounts.config.mint, ctx.accounts.config.vault);
        check_accounts(&ctx.accounts.token_program, &tp, &ctx.accounts.mint, &mint, &ctx.accounts.vault, &vault)?;
        let dst = read_token(&ctx.accounts.owner_tokens, &tp)?;
        require!(dst.mint == mint && dst.owner == ctx.accounts.owner.key(), StakeError::BadTokenAccount);
        let seeds: &[&[u8]] = &[CONFIG_SEED, &[ctx.accounts.config.bump]];
        transfer_checked(
            &ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.mint, &ctx.accounts.owner_tokens,
            &ctx.accounts.config.to_account_info(), amount, ctx.accounts.config.decimals, Some(seeds),
        )?;
        let paid = pay(&mut ctx.accounts.config, &mut ctx.accounts.position, &ctx.accounts.owner.to_account_info())?;
        let c = &mut ctx.accounts.config;
        c.total_weighted = c.total_weighted.checked_sub(ctx.accounts.position.weighted).ok_or(StakeError::Math)?;
        c.total_staked = c.total_staked.checked_sub(amount).ok_or(StakeError::Math)?;
        c.positions = c.positions.checked_sub(1).ok_or(StakeError::Math)?;
        emit!(Unstaked { owner: ctx.accounts.owner.key(), position: ctx.accounts.position.key(), amount, lamports: paid });
        Ok(())
    }

    /// The tier table for new stakes, up to MAX_DAYS. Positions already made keep their own weight and unlock time.
    pub fn set_tiers(ctx: Context<Admin>, tiers: [Tier; TIERS]) -> Result<()> {
        for t in tiers.iter() {
            require!(t.days >= 1 && t.days <= MAX_DAYS, StakeError::BadTier);
            require!(t.weight_bps >= 10_000 && t.weight_bps <= 50_000, StakeError::BadTier);
        }
        ctx.accounts.config.tiers = tiers;
        emit!(TiersSet { tiers });
        Ok(())
    }

    /// Hand the admin role (tier table only) to another key.
    pub fn set_admin(ctx: Context<Admin>, admin: Pubkey) -> Result<()> {
        ctx.accounts.config.admin = admin;
        emit!(AdminSet { admin });
        Ok(())
    }
}

/// Legacy positions keep the original floor(weight * accumulator / PRECISION) - debt.
/// Split off the whole part first. A large, old accumulator can otherwise cause
/// an intermediate overflow even when the resulting balance fits.
fn legacy_due(weight: u128, acc: u128, debt: u128) -> Result<u128> {
    let whole = weight.checked_mul(acc / PRECISION).ok_or(StakeError::Math)?;
    let part = weight.checked_mul(acc % PRECISION).ok_or(StakeError::Math)? / PRECISION;
    whole.checked_add(part).and_then(|x| x.checked_sub(debt)).ok_or_else(|| error!(StakeError::Math))
}

/// This program's current upgrade authority, read from its ProgramData account
/// (bincode: u32 tag 3, u64 slot, Option<Pubkey>). None once the program is immutable.
fn upgrade_authority(a: &AccountInfo) -> Result<Option<Pubkey>> {
    let (expected, _) = Pubkey::find_program_address(&[crate::ID.as_ref()], &UPGRADEABLE_LOADER);
    require!(a.key() == expected && *a.owner == UPGRADEABLE_LOADER, StakeError::BadProgramData);
    let d = a.try_borrow_data()?;
    require!(d.len() >= 45 && d[0..4] == 3u32.to_le_bytes(), StakeError::BadProgramData);
    Ok(if d[12] == 1 { Some(Pubkey::new_from_array(d[13..45].try_into().unwrap())) } else { None })
}

/// The base layout every token account shares (SPL Token and Token-2022): mint, owner, amount, state.
pub struct TokenBase { pub mint: Pubkey, pub owner: Pubkey, pub amount: u64 }

fn read_token(a: &AccountInfo, tp: &Pubkey) -> Result<TokenBase> {
    require!(*a.owner == *tp, StakeError::BadTokenAccount);
    let d = a.try_borrow_data()?;
    // a token account is 165 bytes, or more with Token-2022 extensions (then byte 165 says "account", 2)
    require!(d.len() == 165 || (d.len() > 165 && d[165] == 2), StakeError::BadTokenAccount);
    require!(d[108] == 1, StakeError::BadTokenAccount); // initialized, not frozen
    Ok(TokenBase {
        mint: Pubkey::new_from_array(d[0..32].try_into().unwrap()),
        owner: Pubkey::new_from_array(d[32..64].try_into().unwrap()),
        amount: u64::from_le_bytes(d[64..72].try_into().unwrap()),
    })
}

/// A mint's decimals, after checking it is an initialized mint of that token program.
fn read_mint(a: &AccountInfo, tp: &Pubkey) -> Result<u8> {
    require!(*a.owner == *tp, StakeError::BadTokenAccount);
    let d = a.try_borrow_data()?;
    require!(d.len() == 82 || (d.len() > 165 && d[165] == 1), StakeError::BadTokenAccount);
    require!(d[45] == 1, StakeError::BadTokenAccount);
    Ok(d[44])
}

fn check_accounts(tp_acc: &AccountInfo, tp: &Pubkey, mint_acc: &AccountInfo, mint: &Pubkey, vault_acc: &AccountInfo, vault: &Pubkey) -> Result<()> {
    require!(tp_acc.key() == *tp, StakeError::BadTokenAccount);
    require!(mint_acc.key() == *mint, StakeError::BadTokenAccount);
    require!(vault_acc.key() == *vault, StakeError::BadTokenAccount);
    Ok(())
}

/// The token program's TransferChecked (instruction 12), the same in SPL Token and Token-2022.
#[allow(clippy::too_many_arguments)]
fn transfer_checked<'info>(tp: &AccountInfo<'info>, from: &AccountInfo<'info>, mint: &AccountInfo<'info>, to: &AccountInfo<'info>, authority: &AccountInfo<'info>, amount: u64, decimals: u8, seeds: Option<&[&[u8]]>) -> Result<()> {
    let mut data = Vec::with_capacity(10);
    data.push(12u8);
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(decimals);
    let ix = Instruction {
        program_id: tp.key(),
        accounts: vec![AccountMeta::new(from.key(), false), AccountMeta::new_readonly(mint.key(), false), AccountMeta::new(to.key(), false), AccountMeta::new_readonly(authority.key(), true)],
        data,
    };
    let infos = [from.clone(), mint.clone(), to.clone(), authority.clone(), tp.clone()];
    match seeds { Some(s) => invoke_signed(&ix, &infos, &[s])?, None => invoke(&ix, &infos)? }
    Ok(())
}

/// What a position can claim now. A v1 rounding shortfall must never block
/// withdrawal of the principal or consume rent or unrelated SOL transfers.
pub fn claimable(c: &Config, p: &Position) -> Result<u64> {
    let due = if p.reward_debt & ENTRY_TAG != 0 {
        let entry = p.reward_debt & !ENTRY_TAG;
        let delta = c.acc_reward_per_share.checked_sub(entry).ok_or(StakeError::Math)?;
        // For every deposit while open, weighted <= total_weighted. Thus weighted *
        // delta <= (funding since entry) * PRECISION and fits in u128. Subtracting
        // claims after the lifetime floor carries the fraction across claims.
        let earned = p.weighted.checked_mul(delta).ok_or(StakeError::Math)? / PRECISION;
        earned.checked_sub(u128::from(p.claimed)).ok_or(StakeError::Math)?
    } else {
        legacy_due(p.weighted, c.acc_reward_per_share, p.reward_debt)?
    };
    let remaining = c.funded_total.saturating_sub(c.claimed_total);
    Ok(due.min(u128::from(remaining)) as u64)
}

/// Pay a position its claimable SOL out of the config account, which keeps its own rent.
fn pay<'info>(c: &mut Account<'info, Config>, p: &mut Account<'info, Position>, to: &AccountInfo<'info>) -> Result<u64> {
    let due = claimable(c, p)?;
    if due == 0 {
        return Ok(0);
    }
    let from = c.to_account_info();
    let keep = Rent::get()?.minimum_balance(from.data_len());
    require!(from.lamports().checked_sub(due).ok_or(StakeError::Math)? >= keep, StakeError::Math);
    **from.try_borrow_mut_lamports()? -= due;
    **to.try_borrow_mut_lamports()? = to.lamports().checked_add(due).ok_or(StakeError::Math)?;
    if p.reward_debt & ENTRY_TAG == 0 {
        p.reward_debt = p.reward_debt.checked_add(u128::from(due)).ok_or(StakeError::Math)?;
    }
    p.claimed = p.claimed.checked_add(due).ok_or(StakeError::Math)?;
    c.claimed_total = c.claimed_total.checked_add(due).ok_or(StakeError::Math)?;
    Ok(due)
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct Tier {
    pub days: u32,
    pub weight_bps: u16,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub token_program: Pubkey,
    pub decimals: u8,
    pub bump: u8,
    pub tiers: [Tier; TIERS],
    pub acc_reward_per_share: u128,
    pub total_weighted: u128,
    pub total_staked: u64,
    pub funded_total: u64,
    pub claimed_total: u64,
    pub positions: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub id: u64,
    pub amount: u64,
    pub tier: u8,
    pub weight_bps: u16,
    pub weighted: u128,
    pub start: i64,
    pub unlock: i64,
    /// ENTRY_TAG | accumulator at entry, or a v1 running lamport debt with the tag clear.
    pub reward_debt: u128,
    pub claimed: u64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// CHECK: read_mint checks its owner (the token program) and layout
    pub mint: UncheckedAccount<'info>,
    /// CHECK: the config account's associated token account for the mint, checked in initialize
    pub vault: UncheckedAccount<'info>,
    /// CHECK: SPL Token or Token-2022, checked in initialize
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: this program's ProgramData account; upgrade_authority checks its address, owner and layout
    pub program_data: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(amount: u64, tier: u8, id: u64)]
pub struct Stake<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = owner, space = 8 + Position::INIT_SPACE, seeds = [POSITION_SEED, owner.key().as_ref(), &id.to_le_bytes()], bump)]
    pub position: Account<'info, Position>,
    /// CHECK: must be config.mint (check_accounts)
    pub mint: UncheckedAccount<'info>,
    /// CHECK: a token account of config.mint owned by the signer (read_token)
    #[account(mut)]
    pub owner_tokens: UncheckedAccount<'info>,
    /// CHECK: must be config.vault (check_accounts)
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: must be config.token_program (check_accounts)
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Fund<'info> {
    #[account(mut)]
    pub funder: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [POSITION_SEED, owner.key().as_ref(), &position.id.to_le_bytes()], bump = position.bump, has_one = owner)]
    pub position: Account<'info, Position>,
}

#[derive(Accounts)]
pub struct Unstake<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, close = owner, seeds = [POSITION_SEED, owner.key().as_ref(), &position.id.to_le_bytes()], bump = position.bump, has_one = owner)]
    pub position: Account<'info, Position>,
    /// CHECK: must be config.mint (check_accounts)
    pub mint: UncheckedAccount<'info>,
    /// CHECK: a token account of config.mint owned by the signer (read_token)
    #[account(mut)]
    pub owner_tokens: UncheckedAccount<'info>,
    /// CHECK: must be config.vault (check_accounts)
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: must be config.token_program (check_accounts)
    pub token_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Admin<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
}

#[event]
pub struct Initialized { pub admin: Pubkey, pub mint: Pubkey, pub vault: Pubkey }
#[event]
pub struct Staked { pub owner: Pubkey, pub position: Pubkey, pub id: u64, pub amount: u64, pub tier: u8, pub weight_bps: u16, pub unlock: i64 }
#[event]
pub struct Funded { pub funder: Pubkey, pub lamports: u64, pub total_weighted: u128, pub funded_total: u64 }
#[event]
pub struct Claimed { pub owner: Pubkey, pub position: Pubkey, pub lamports: u64 }
#[event]
pub struct Unstaked { pub owner: Pubkey, pub position: Pubkey, pub amount: u64, pub lamports: u64 }
#[event]
pub struct TiersSet { pub tiers: [Tier; TIERS] }
#[event]
pub struct AdminSet { pub admin: Pubkey }

#[error_code]
pub enum StakeError {
    #[msg("amount must be more than zero")]
    ZeroAmount,
    #[msg("no such tier")]
    BadTier,
    #[msg("nothing is staked yet: rewards would have no one to go to")]
    NothingStaked,
    #[msg("this position is still locked")]
    Locked,
    #[msg("arithmetic out of range")]
    Math,
    #[msg("a token account, mint, vault or token program that is not this staking pool's")]
    BadTokenAccount,
    #[msg("only the program's upgrade authority can initialize it")]
    NotUpgradeAuthority,
    #[msg("not this program's ProgramData account")]
    BadProgramData,
}
