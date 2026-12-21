//! Jupiter's own parity harness (`jupiter-amm-test-kit`, from GitHub `jup-ag/jupiter-amm-interface`
//! main) on the calm mainnet pool: for each swap it builds the adapter from the snapshot, quotes,
//! runs the program's real swap instruction (the deployed calm program binary) in LiteSVM and asserts
//! the user's output equals the quote exactly. Both directions; $calm is the Token-2022 side, so every
//! swap runs through both token programs.
//!
//! Offline: the fixtures are committed. To re-snapshot from mainnet:
//!   REFRESH=1 RPC=<mainnet-url> cargo test --test parity
use calm_jupiter::{encode_swap, CalmAmm};
use jupiter_amm_test_kit::{assert_pool_parity, PoolTest};
use solana_pubkey::Pubkey;

pub const POOL: Pubkey = Pubkey::from_str_const("Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM");
/// mint A: $calm, Token-2022 (metadata extensions only), 6 decimals
pub const COIN: Pubkey = Pubkey::from_str_const("5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump");
/// mint B: SPL Token, 9 decimals
pub const WSOL: Pubkey = Pubkey::from_str_const("So11111111111111111111111111111111111111112");

#[test]
fn calm_pool() {
    let test = PoolTest::new(POOL)
        .add_swap(WSOL, COIN, 1_000_000) // 0.001 SOL in
        .add_swap(WSOL, COIN, 10_000_000) // 0.01 SOL in
        .add_swap(WSOL, COIN, 100_000_000) // 0.1 SOL in
        .add_swap(COIN, WSOL, 1_000_000_000) // 1,000 coin in
        .add_swap(COIN, WSOL, 18_000_000_000) // 18,000 coin in
        .add_swap(COIN, WSOL, 250_000_000_000); // 250,000 coin in
    assert_pool_parity::<CalmAmm>(&test, encode_swap);
}
