//! The adapter against vectors from the site's own code (jupiter/vectors.mjs): quotes from the
//! JavaScript pool math, account lists from the JavaScript instruction builder, pool accounts in the
//! program's byte layout, and the mainnet pool's own account.
use base64::{engine::general_purpose::STANDARD, Engine};
use calm_jupiter::{parse_pool, swap_data, CalmAmm, PROGRAM_ID};
use jupiter_amm_interface::{Amm, AmmContext, ClockRef, FlowType, KeyedAccount, QuoteParams, SwapMode, SwapParams};
use std::collections::HashMap;
use serde_json::Value;
use solana_account::Account;
use solana_pubkey::Pubkey;
use std::str::FromStr;
use std::sync::atomic::Ordering;

fn pk(v: &Value) -> Pubkey {
    Pubkey::from_str(v.as_str().unwrap()).unwrap()
}
fn acct(owner: Pubkey, data: Vec<u8>) -> Account {
    Account { lamports: 1_000_000, data, owner, executable: false, rent_epoch: 0 }
}
fn quote_params(amount: u64, input_mint: Pubkey, output_mint: Pubkey) -> QuoteParams {
    QuoteParams { amount, input_mint, output_mint, swap_mode: SwapMode::ExactIn, flow_type: FlowType::default() }
}

/// An adapter for one vector, loaded and updated as Jupiter does, its clock at the vector's slot.
fn load(c: &Value) -> CalmAmm {
    let key = pk(&c["pool"]);
    let data = STANDARD.decode(c["data"].as_str().unwrap()).unwrap();
    let ctx = AmmContext { clock_ref: ClockRef::default() };
    ctx.clock_ref.slot.store(c["slot"].as_str().unwrap().parse().unwrap(), Ordering::Relaxed);
    let mut amm = CalmAmm::from_keyed_account(&KeyedAccount { key, account: acct(PROGRAM_ID, data.clone()), params: None }, &ctx).unwrap();
    let v = parse_pool(&data).unwrap();
    let mut map: HashMap<Pubkey, Box<Account>> = HashMap::new();
    map.insert(key, Box::new(acct(PROGRAM_ID, data)));
    map.insert(v.mint_a, Box::new(acct(pk(&c["progA"]), vec![0; 82])));
    map.insert(v.mint_b, Box::new(acct(pk(&c["progB"]), vec![0; 82])));
    assert_eq!(amm.get_accounts_to_update(), vec![key, v.mint_a, v.mint_b]);
    amm.update(&map).unwrap();
    amm
}

#[test]
fn quotes_and_accounts_match_the_site() {
    let all: Value = serde_json::from_str(include_str!("vectors.json")).unwrap();
    let user = pk(&all["user"]);
    let jup = Pubkey::new_unique();
    let (mut quoted, mut rejected, mut mainnet) = (0, 0, 0);
    for (i, c) in all["cases"].as_array().unwrap().iter().enumerate() {
        let amm = load(c);
        let (inm, outm) = (pk(&c["inMint"]), pk(&c["outMint"]));
        let amount: u64 = c["amount"].as_str().unwrap().parse().unwrap();
        let q = amm.quote(&quote_params(amount, inm, outm));
        mainnet += c["mainnet"].as_bool().unwrap_or(false) as usize;
        match c["out"].as_str() {
            None => {
                assert!(q.is_err(), "case {i}: the program rejects this swap, the adapter quoted {:?}", q.unwrap());
                rejected += 1;
                continue;
            }
            Some(out) => {
                let q = q.unwrap_or_else(|e| panic!("case {i}: {e}"));
                assert_eq!(q.out_amount.to_string(), out, "case {i}: out");
                assert_eq!(q.fee_amount.to_string(), c["feeAmount"].as_str().unwrap(), "case {i}: fee amount");
                assert_eq!(q.in_amount, amount);
                assert_eq!(q.fee_mint, inm);
                let ppm = c["feePpm"].as_u64().unwrap();
                assert_eq!(q.fee_pct * rust_decimal::Decimal::from(1_000_000u32), rust_decimal::Decimal::from(ppm), "case {i}: fee rate");
                quoted += 1;
            }
        }
        // accounts: the same list, flags included, as the site's builder gives for this swap
        let sp = SwapParams {
            swap_mode: SwapMode::ExactIn, in_amount: amount, out_amount: 0, source_mint: inm, destination_mint: outm,
            source_token_account: pk(&c["source"]), destination_token_account: pk(&c["destination"]),
            token_transfer_authority: user, user, payer: user, quote_mint_to_referrer: None, jupiter_program_id: &jup,
            missing_dynamic_accounts_as_default: false,
        };
        let metas = amm.get_swap_and_account_metas(&sp).unwrap().account_metas;
        let want = c["accounts"].as_array().unwrap();
        assert_eq!(metas.len(), want.len(), "case {i}: account count");
        assert_eq!(amm.get_accounts_len(), want.len(), "case {i}: accounts len");
        for (j, (m, w)) in metas.iter().zip(want).enumerate() {
            assert_eq!(m.pubkey, pk(&w["pubkey"]), "case {i}: account {j}");
            assert_eq!(m.is_signer, w["signer"].as_bool().unwrap(), "case {i}: account {j} signer");
            assert_eq!(m.is_writable, w["writable"].as_bool().unwrap(), "case {i}: account {j} writable");
        }
        // instruction data, with the quoted output as the minimum
        let a_to_b = inm == amm.view().mint_a;
        let out: u64 = c["out"].as_str().unwrap().parse().unwrap();
        let hex: String = swap_data(amount, out, a_to_b).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, c["ixData"].as_str().unwrap(), "case {i}: instruction data");
    }
    assert!(quoted >= 500 && rejected >= 30 && mainnet >= 20, "quoted {quoted}, rejected {rejected}, mainnet {mainnet}");
    println!("{quoted} quotes and account lists match, {rejected} rejections match, {mainnet} on the mainnet pool's account");
}

#[test]
fn refuses_what_it_cannot_quote() {
    let all: Value = serde_json::from_str(include_str!("vectors.json")).unwrap();
    let c = all["cases"].as_array().unwrap().iter().find(|c| c["mainnet"].as_bool() == Some(true)).unwrap();
    let amm = load(c);
    let (a, b) = (amm.view().mint_a, amm.view().mint_b);
    assert!(amm.quote(&quote_params(1_000_000, a, Pubkey::new_unique())).is_err(), "a mint the pool does not trade");
    assert!(amm.quote(&quote_params(1_000_000, a, a)).is_err(), "same mint both sides");
    let mut exact_out = quote_params(1_000_000, a, b);
    exact_out.swap_mode = SwapMode::ExactOut;
    assert!(amm.quote(&exact_out).is_err() && !amm.supports_exact_out(), "exact-out is not offered");
    assert!(amm.quote(&quote_params(0, a, b)).is_err(), "zero in");
    assert_eq!(amm.get_reserve_mints(), vec![a, b]);
    assert_eq!(amm.get_accounts_len(), 8, "EIDOS is a Token-2022 mint: one more account");
    assert!(amm.is_active());
    // an account that is not an calm pool
    let ctx = AmmContext::default();
    let bad = KeyedAccount { key: Pubkey::new_unique(), account: acct(Pubkey::new_unique(), vec![0; 1360]), params: None };
    assert!(CalmAmm::from_keyed_account(&bad, &ctx).is_err(), "wrong owner");
    let bad = KeyedAccount { key: Pubkey::new_unique(), account: acct(PROGRAM_ID, vec![0; 1360]), params: None };
    assert!(CalmAmm::from_keyed_account(&bad, &ctx).is_err(), "wrong tag");
}
