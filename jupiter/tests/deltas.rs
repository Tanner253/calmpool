//! Every balance a swap touches, not only the user's output: on the same committed
//! snapshot as `parity.rs`, the program's real swap runs in LiteSVM with the quote as its minimum
//! out (as Jupiter sends it), then the test asserts exact deltas on the user's source and
//! destination, both vaults, and the pool account's reserves and fee signal (the bytes the next
//! quote reads), against `calm_core::swap`. A minimum one unit above the quote must fail.
use calm_jupiter::{parse_pool, swap_data, CalmAmm, PROGRAM_ID};
use jupiter_amm_interface::{Amm, AmmContext, ClockRef, FlowType, KeyedAccount, QuoteParams, SwapMode, SwapParams};
use litesvm::LiteSVM;
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;
use std::collections::HashMap;

const POOL: Pubkey = Pubkey::from_str_const("Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM");
const COIN: Pubkey = Pubkey::from_str_const("5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump");
const WSOL: Pubkey = Pubkey::from_str_const("So11111111111111111111111111111111111111112");
const ATA: Pubkey = Pubkey::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM: Pubkey = Pubkey::from_str_const("11111111111111111111111111111111");
const CLOCK: Pubkey = Pubkey::from_str_const("SysvarC1ock11111111111111111111111111111111");
const JUPITER: Pubkey = Pubkey::from_str_const("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");

fn snapshot() -> HashMap<Pubkey, Account> {
    let dir = format!("tests/fixtures/accounts/{POOL}");
    let mut m = HashMap::new();
    for e in std::fs::read_dir(&dir).unwrap_or_else(|e| panic!("{dir}: {e}")) {
        let p = e.unwrap().path();
        if p.extension().and_then(|x| x.to_str()) != Some("bin") {
            continue;
        }
        let key: Pubkey = p.file_stem().unwrap().to_str().unwrap().parse().unwrap();
        m.insert(key, bincode::deserialize_from(std::fs::File::open(&p).unwrap()).unwrap());
    }
    m
}

fn amount(svm: &LiteSVM, k: &Pubkey) -> u64 {
    u64::from_le_bytes(svm.get_account(k).unwrap().data[64..72].try_into().unwrap())
}

fn ata(svm: &mut LiteSVM, user: &Keypair, mint: &Pubkey, prog: &Pubkey, fund: u64) -> Pubkey {
    let u = user.pubkey();
    let (a, _) = Pubkey::find_program_address(&[u.as_ref(), prog.as_ref(), mint.as_ref()], &ATA);
    let ix = Instruction {
        program_id: ATA,
        accounts: vec![
            AccountMeta::new(u, true),
            AccountMeta::new(a, false),
            AccountMeta::new_readonly(u, false),
            AccountMeta::new_readonly(*mint, false),
            AccountMeta::new_readonly(SYSTEM, false),
            AccountMeta::new_readonly(*prog, false),
        ],
        data: vec![0],
    };
    let tx = Transaction::new_signed_with_payer(&[ix], Some(&u), &[user], svm.latest_blockhash());
    svm.send_transaction(tx).expect("create ATA");
    if fund > 0 {
        let mut acc = svm.get_account(&a).unwrap();
        acc.data[64..72].copy_from_slice(&fund.to_le_bytes());
        if *mint == WSOL {
            acc.lamports += fund;
        }
        svm.set_account(a, acc).unwrap();
    }
    a
}

/// One swap in a fresh SVM; returns the out amount.
fn run(snap: &HashMap<Pubkey, Account>, input: Pubkey, output: Pubkey, amt: u64) -> u64 {
    let clock: Clock = bincode::deserialize(&snap[&CLOCK].data).unwrap();
    let ctx = AmmContext { clock_ref: ClockRef::from(clock.clone()) };
    let ka = KeyedAccount { key: POOL, account: snap[&POOL].clone(), params: None };
    let mut amm = CalmAmm::from_keyed_account(&ka, &ctx).unwrap();
    let provider: HashMap<Pubkey, Box<Account>> = snap.iter().map(|(k, a)| (*k, Box::new(a.clone()))).collect();
    amm.update(&provider).unwrap();
    let before = *amm.view();

    let mut svm = LiteSVM::new();
    svm.add_program(PROGRAM_ID, &std::fs::read("tests/fixtures/calm.so").unwrap()).unwrap();
    for (k, a) in snap {
        if !a.executable {
            svm.set_account(*k, a.clone()).unwrap();
        }
    }
    assert_eq!(svm.get_sysvar::<Clock>().slot, clock.slot, "the SVM runs at the snapshot's slot");
    let user = Keypair::new();
    svm.airdrop(&user.pubkey(), 10_000_000_000).unwrap();
    let prog = |m: &Pubkey| snap[m].owner;
    let src = ata(&mut svm, &user, &input, &prog(&input), amt);
    let dst = ata(&mut svm, &user, &output, &prog(&output), 0);

    let q = amm
        .quote(&QuoteParams { amount: amt, input_mint: input, output_mint: output, swap_mode: SwapMode::ExactIn, flow_type: FlowType::default() })
        .unwrap();
    let metas = amm
        .get_swap_and_account_metas(&SwapParams {
            swap_mode: SwapMode::ExactIn, in_amount: amt, out_amount: q.out_amount, source_mint: input, destination_mint: output,
            source_token_account: src, destination_token_account: dst, token_transfer_authority: user.pubkey(),
            user: user.pubkey(), payer: user.pubkey(), quote_mint_to_referrer: None, jupiter_program_id: &JUPITER,
            missing_dynamic_accounts_as_default: false,
        })
        .unwrap()
        .account_metas;
    let a_to_b = input == before.mint_a;
    let send = |svm: &mut LiteSVM, min_out: u64| {
        let ix = Instruction { program_id: PROGRAM_ID, accounts: metas.clone(), data: swap_data(amt, min_out, a_to_b) };
        svm.expire_blockhash();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&user.pubkey()), &[&user], svm.latest_blockhash());
        svm.send_transaction(tx)
    };
    let (va, vb) = (amount(&svm, &before.vault_a), amount(&svm, &before.vault_b));

    // one unit more than the quote: the program refuses and nothing moves
    assert!(send(&mut svm, q.out_amount + 1).is_err(), "{amt} {input}: minimum above the quote must fail");
    assert_eq!((amount(&svm, &src), amount(&svm, &dst)), (amt, 0));

    send(&mut svm, q.out_amount).unwrap_or_else(|e| panic!("{amt} {input}: swap at the quoted minimum failed: {:?}", e.err));

    // the user's two accounts
    assert_eq!(amount(&svm, &src), 0, "user pays exactly the amount in");
    assert_eq!(amount(&svm, &dst), q.out_amount, "user receives exactly the quote");
    // both vaults
    let (va2, vb2) = (amount(&svm, &before.vault_a), amount(&svm, &before.vault_b));
    if a_to_b {
        assert_eq!((va2 - va, vb - vb2), (amt, q.out_amount), "vault deltas");
    } else {
        assert_eq!((vb2 - vb, va - va2), (amt, q.out_amount), "vault deltas");
    }
    // the pool account: reserves and fee signal as the shared core math predicts
    let g = calm_core::decode(&before.genome).unwrap();
    let dir = if a_to_b { calm_core::Dir::AToB } else { calm_core::Dir::BToA };
    let want = calm_core::swap(&g, &before.pool, dir, amt, 0, clock.slot).unwrap();
    assert_eq!((want.out, want.fee_amt), (q.out_amount, q.fee_amount));
    let after = parse_pool(&svm.get_account(&POOL).unwrap().data).unwrap();
    assert_eq!(after.pool, want.pool, "pool reserves and signal after the swap");
    assert_eq!((after.genome, after.generation), (before.genome, before.generation), "a swap never touches the genome");
    // the next quote reads the new state: reserves follow the vaults
    assert_eq!((after.pool.ra, after.pool.rb), (before.pool.ra + if a_to_b { amt } else { 0 } - if a_to_b { 0 } else { q.out_amount },
        before.pool.rb + if a_to_b { 0 } else { amt } - if a_to_b { q.out_amount } else { 0 }));
    println!("{} {amt:>15} -> {:>15} out, fee {} ({}), exact on user, vaults and pool", if a_to_b { "COIN->SOL" } else { "SOL->COIN" }, q.out_amount, q.fee_amount, q.fee_pct);
    q.out_amount
}

#[test]
fn exact_deltas_both_directions() {
    let snap = snapshot();
    assert_eq!(snap[&COIN].owner, calm_jupiter::TOKEN_2022, "$calm is the Token-2022 side");
    assert_eq!(snap[&WSOL].owner, calm_jupiter::TOKEN_PROGRAM);
    for amt in [1_000_000, 10_000_000, 100_000_000] {
        run(&snap, WSOL, COIN, amt);
    }
    for amt in [1_000_000_000, 18_000_000_000, 250_000_000_000] {
        run(&snap, COIN, WSOL, amt);
    }
}
