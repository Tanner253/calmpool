//! calm-sim: replay real Solana swap flow against candidate genomes and score LP net.
//!
//! Every swap goes through `calm_core::swap`, the same integer code the on-chain program runs and
//! the differential tests tie to the Lean model. The market model around it is ours and simple:
//!
//! * Price path: real one-minute candles, walked open, low/high, high/low, close (4 ticks a minute).
//! * Arbitrage: at every tick an arbitrageur trades the pool to the edge of its no-arbitrage band,
//!   at the fee the genome charges for that direction, if the profit clears a small threshold.
//! * Uninformed flow: half of the real pool's per-minute volume, split into trades drawn from the
//!   real trade-size distribution, random side. Each trade routes on price: its all-in cost here
//!   (fee, any gap between pool and market price, impact) minus the impact a same-size pool at the
//!   market price would have, against the replayed venue's fee:
//!   share = exp(1 - excess cost / reference fee), capped at 2.5x, applied per trade (thinning).
//!   A pool that overcharges, or quotes a stale price, gets less flow.
//! * Score: LP value minus holding the initial deposit (marked at the final price), in basis points
//!   of the deposit per day. Each pool's 72 hours are cut into 6-hour windows; each window starts
//!   from a fresh pool at that moment's price. Windows are tagged calm or volatile by realized
//!   volatility (halves), and the two regimes count equally.
//!
//! Usage:
//!   calm-sim score  <market.txt> [train|test|all] [--slots-per-min N]  < genomes (hex per line)  > one JSON line per genome
//!   calm-sim trace  <market.txt> [train|test|all] [--slots-per-min N]  < genomes (hex per line)  > JSON traces of showcase windows
//! --slots-per-min is the clock the replay runs on: how many slots pass in each one-minute candle.
//! The default, 150, is Solana's 0.4 s target (devnet, local); a mainnet run passes the rate it
//! measured, since the pool's signals decay per slot and mainnet's slots run faster than the target.
//! The most recent quarter of each pool's windows is the test split; evolution selects on train.
use calm_sim::{build_windows, parse_market, score_line, trace_json, unhex, decode, Genome, Split, SLOTS_PER_MIN};
use std::io::{self, Read, Write};

fn main() {
    let mut args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--slots-per-min") {
        let n: u64 = args.get(i + 1).and_then(|v| v.parse().ok()).filter(|&n| (60..=6000).contains(&n)).unwrap_or_else(|| {
            eprintln!("--slots-per-min: an integer from 60 to 6000");
            std::process::exit(2);
        });
        SLOTS_PER_MIN.store(n, std::sync::atomic::Ordering::Relaxed);
        args.drain(i..i + 2);
    }
    if args.len() < 3 {
        eprintln!("usage: calm-sim score|trace <market.txt> < genomes");
        std::process::exit(2);
    }
    let text = std::fs::read_to_string(&args[2]).expect("market file");
    let data = parse_market(&text);
    let split = match args.get(3).map(|s| s.as_str()) {
        Some("train") => Split::Train,
        Some("test") => Split::Test,
        _ => Split::All,
    };
    let wins = build_windows(&data, split);
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let genomes: Vec<(String, Option<Genome>)> = input
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| (l.trim().to_string(), unhex(l).and_then(|b| decode(&b))))
        .collect();
    let stdout = io::stdout();
    let mut out = stdout.lock();
    match args[1].as_str() {
        "score" => {
            let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(genomes.len().max(1));
            let mut lines = vec![String::new(); genomes.len()];
            std::thread::scope(|s| {
                let chunks: Vec<_> = lines.chunks_mut(genomes.len().div_ceil(threads).max(1)).collect();
                let mut start = 0;
                for chunk in chunks {
                    let len = chunk.len();
                    let gs = &genomes[start..start + len];
                    let (data, wins) = (&data, &wins);
                    s.spawn(move || {
                        for (slot, (raw, g)) in chunk.iter_mut().zip(gs) {
                            *slot = match g {
                                Some(g) => score_line(raw, g, data, wins),
                                None => format!("{{\"genome\":\"{}\",\"error\":\"invalid genome\"}}", raw),
                            };
                        }
                    });
                    start += len;
                }
            });
            for l in lines {
                writeln!(out, "{}", l).unwrap();
            }
        }
        "trace" => {
            writeln!(out, "{}", trace_json(&data, &wins, &genomes)).unwrap();
        }
        _ => {
            eprintln!("unknown mode");
            std::process::exit(2);
        }
    }
}
