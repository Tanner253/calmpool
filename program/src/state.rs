//! Pool account layout. Fixed size, little-endian, read by the website and the loop.
//!
//! ```text
//!    0   8  discriminator "CALMPL01"
//!    8   1  pool bump        9  1 vault A bump   10  1 vault B bump   11  1 LP bump
//!   12   4  generation u32
//!   16  32  authority        48 32 mint A        80 32 mint B
//!  112  32  vault A         144 32 vault B      176 32 LP mint
//!  208   8  timelock (slots)
//!  216   8  reserve A       224  8 reserve B    232  8 LP supply (includes 1000 locked)
//!  240   4  vol (bps)       244  4 drift (bps, signed)   248 8 decay anchor (slot)
//!  256  80  active genome   336 32 active certificate hash   368 8 active since (slot)
//!  376   1  pending flag    384 80 pending genome   464 32 pending cert   496 8 eta   504 8 proposed
//!  512   8  swap count      520 16 volume A   536 16 volume B   552 16 fees A   568 16 fees B
//!  584   4  history length  592 16 x 48: (generation u32, pad u32, slot u64, cert [32])
//! ```
use calm_core::{Dir, Pool, Sig};
use solana_program::{program_error::ProgramError, pubkey::Pubkey};

pub const POOL_SIZE: usize = 1360;
pub const DISCRIMINATOR: [u8; 8] = *b"CALMPL01";
pub const HISTORY_LEN: usize = 16;

#[derive(Clone, Copy)]
pub struct Pending {
    pub genome: [u8; 80],
    pub cert: [u8; 32],
    pub eta: u64,
    pub proposed: u64,
}

#[derive(Clone, Copy, Default)]
pub struct History {
    pub generation: u32,
    pub slot: u64,
    pub cert: [u8; 32],
}

#[derive(Clone, Copy, Default)]
pub struct HistoryRing {
    pub len: u32,
    pub items: [History; HISTORY_LEN],
}

impl HistoryRing {
    pub fn push(&mut self, h: History) {
        let i = self.len as usize % HISTORY_LEN;
        self.items[i] = h;
        self.len += 1;
    }
}

pub struct PoolState {
    pub bump: u8,
    pub vault_a_bump: u8,
    pub vault_b_bump: u8,
    pub lp_bump: u8,
    pub generation: u32,
    pub authority: Pubkey,
    pub mint_a: Pubkey,
    pub mint_b: Pubkey,
    pub vault_a: Pubkey,
    pub vault_b: Pubkey,
    pub lp_mint: Pubkey,
    pub timelock: u64,
    pub pool: Pool,
    pub genome: [u8; 80],
    pub cert: [u8; 32],
    pub active_since: u64,
    pub pending: Option<Pending>,
    pub swaps: u64,
    pub volume_a: u128,
    pub volume_b: u128,
    pub fees_a: u128,
    pub fees_b: u128,
    pub history: HistoryRing,
}

fn u32_at(d: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(d[o..o + 4].try_into().unwrap())
}
fn u64_at(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn u128_at(d: &[u8], o: usize) -> u128 {
    u128::from_le_bytes(d[o..o + 16].try_into().unwrap())
}
fn key_at(d: &[u8], o: usize) -> Pubkey {
    Pubkey::new_from_array(d[o..o + 32].try_into().unwrap())
}

impl PoolState {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        bump: u8,
        vault_a_bump: u8,
        vault_b_bump: u8,
        lp_bump: u8,
        authority: Pubkey,
        mint_a: Pubkey,
        mint_b: Pubkey,
        vault_a: Pubkey,
        vault_b: Pubkey,
        lp_mint: Pubkey,
        timelock: u64,
        genome: [u8; 80],
        cert: [u8; 32],
        now: u64,
    ) -> Self {
        let mut history = HistoryRing::default();
        history.push(History { generation: 0, slot: now, cert });
        PoolState {
            bump,
            vault_a_bump,
            vault_b_bump,
            lp_bump,
            generation: 0,
            authority,
            mint_a,
            mint_b,
            vault_a,
            vault_b,
            lp_mint,
            timelock,
            pool: Pool { ra: 0, rb: 0, supply: 0, sig: Sig { vol: 0, drift: 0, anchor: now } },
            genome,
            cert,
            active_since: now,
            pending: None,
            swaps: 0,
            volume_a: 0,
            volume_b: 0,
            fees_a: 0,
            fees_b: 0,
            history,
        }
    }

    pub fn load(d: &[u8]) -> Result<Self, ProgramError> {
        if d.len() < POOL_SIZE || d[0..8] != DISCRIMINATOR {
            return Err(ProgramError::InvalidAccountData);
        }
        let pending = if d[376] == 1 {
            Some(Pending {
                genome: d[384..464].try_into().unwrap(),
                cert: d[464..496].try_into().unwrap(),
                eta: u64_at(d, 496),
                proposed: u64_at(d, 504),
            })
        } else {
            None
        };
        let mut history = HistoryRing { len: u32_at(d, 584), ..Default::default() };
        for i in 0..HISTORY_LEN {
            let o = 592 + 48 * i;
            history.items[i] = History { generation: u32_at(d, o), slot: u64_at(d, o + 8), cert: d[o + 16..o + 48].try_into().unwrap() };
        }
        Ok(PoolState {
            bump: d[8],
            vault_a_bump: d[9],
            vault_b_bump: d[10],
            lp_bump: d[11],
            generation: u32_at(d, 12),
            authority: key_at(d, 16),
            mint_a: key_at(d, 48),
            mint_b: key_at(d, 80),
            vault_a: key_at(d, 112),
            vault_b: key_at(d, 144),
            lp_mint: key_at(d, 176),
            timelock: u64_at(d, 208),
            pool: Pool {
                ra: u64_at(d, 216),
                rb: u64_at(d, 224),
                supply: u64_at(d, 232),
                sig: Sig { vol: u32_at(d, 240), drift: u32_at(d, 244) as i32, anchor: u64_at(d, 248) },
            },
            genome: d[256..336].try_into().unwrap(),
            cert: d[336..368].try_into().unwrap(),
            active_since: u64_at(d, 368),
            pending,
            swaps: u64_at(d, 512),
            volume_a: u128_at(d, 520),
            volume_b: u128_at(d, 536),
            fees_a: u128_at(d, 552),
            fees_b: u128_at(d, 568),
            history,
        })
    }

    pub fn store(&self, d: &mut [u8]) -> Result<(), ProgramError> {
        if d.len() < POOL_SIZE {
            return Err(ProgramError::AccountDataTooSmall);
        }
        d[0..8].copy_from_slice(&DISCRIMINATOR);
        d[8] = self.bump;
        d[9] = self.vault_a_bump;
        d[10] = self.vault_b_bump;
        d[11] = self.lp_bump;
        d[12..16].copy_from_slice(&self.generation.to_le_bytes());
        d[16..48].copy_from_slice(self.authority.as_ref());
        d[48..80].copy_from_slice(self.mint_a.as_ref());
        d[80..112].copy_from_slice(self.mint_b.as_ref());
        d[112..144].copy_from_slice(self.vault_a.as_ref());
        d[144..176].copy_from_slice(self.vault_b.as_ref());
        d[176..208].copy_from_slice(self.lp_mint.as_ref());
        d[208..216].copy_from_slice(&self.timelock.to_le_bytes());
        d[216..224].copy_from_slice(&self.pool.ra.to_le_bytes());
        d[224..232].copy_from_slice(&self.pool.rb.to_le_bytes());
        d[232..240].copy_from_slice(&self.pool.supply.to_le_bytes());
        d[240..244].copy_from_slice(&self.pool.sig.vol.to_le_bytes());
        d[244..248].copy_from_slice(&self.pool.sig.drift.to_le_bytes());
        d[248..256].copy_from_slice(&self.pool.sig.anchor.to_le_bytes());
        d[256..336].copy_from_slice(&self.genome);
        d[336..368].copy_from_slice(&self.cert);
        d[368..376].copy_from_slice(&self.active_since.to_le_bytes());
        match &self.pending {
            Some(p) => {
                d[376] = 1;
                d[384..464].copy_from_slice(&p.genome);
                d[464..496].copy_from_slice(&p.cert);
                d[496..504].copy_from_slice(&p.eta.to_le_bytes());
                d[504..512].copy_from_slice(&p.proposed.to_le_bytes());
            }
            None => {
                d[376] = 0;
                d[384..512].fill(0);
            }
        }
        d[512..520].copy_from_slice(&self.swaps.to_le_bytes());
        d[520..536].copy_from_slice(&self.volume_a.to_le_bytes());
        d[536..552].copy_from_slice(&self.volume_b.to_le_bytes());
        d[552..568].copy_from_slice(&self.fees_a.to_le_bytes());
        d[568..584].copy_from_slice(&self.fees_b.to_le_bytes());
        d[584..588].copy_from_slice(&self.history.len.to_le_bytes());
        for i in 0..HISTORY_LEN {
            let o = 592 + 48 * i;
            let h = &self.history.items[i];
            d[o..o + 4].copy_from_slice(&h.generation.to_le_bytes());
            d[o + 4..o + 8].fill(0);
            d[o + 8..o + 16].copy_from_slice(&h.slot.to_le_bytes());
            d[o + 16..o + 48].copy_from_slice(&h.cert);
        }
        Ok(())
    }

    pub fn record_swap(&mut self, dir: Dir, amount_in: u64, fee_amt: u64) {
        self.swaps += 1;
        match dir {
            Dir::AToB => {
                self.volume_a += amount_in as u128;
                self.fees_a += fee_amt as u128;
            }
            Dir::BToA => {
                self.volume_b += amount_in as u128;
                self.fees_b += fee_amt as u128;
            }
        }
    }
}
