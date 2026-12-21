//! calm-sim (library): replay real Solana swap flow against candidate genomes and score LP net.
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
//! The command-line tool (src/main.rs) and the browser build (engine/sim-wasm, the Fee Lab) both
//! call this library, so a score is the same number wherever it is computed.
use calm_core::genome::GENOME_LEN;
pub use calm_core::{decode, Genome};
use calm_core::{decay, fee_of, swap, Dir, Pool, Sig};

const SLOTS_PER_MIN_DEFAULT: u64 = 150;
pub static SLOTS_PER_MIN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(SLOTS_PER_MIN_DEFAULT);
fn spm() -> u64 {
    SLOTS_PER_MIN.load(std::sync::atomic::Ordering::Relaxed)
}
const WIN: usize = 360;
const R0: u64 = 1_000_000_000_000;
const NOISE_SHARE: f64 = 0.5;
const M_MAX: f64 = 2.5;
const ARB_MIN_PROFIT: f64 = 1e-8;
const MAX_NOISE_PER_MIN: usize = 60;
// The four price ticks of a minute (open, low/high, high/low, close), as fractions of 150 slots:
// [0, 37, 75, 112] at the default rate, scaled to the run's rate.
fn ticks() -> [u64; 4] {
    let m = spm();
    [0, m * 37 / 150, m * 75 / 150, m * 112 / 150]
}
const TRACE_EVERY: usize = 5;

struct Minute {
    o: f64,
    h: f64,
    l: f64,
    c: f64,
    vf: f64,
}

pub struct Dataset {
    id: String,
    fee_ref: f64,
    sizes: Vec<f64>,
    minutes: Vec<Minute>,
}

#[derive(Clone, Copy)]
enum Ev {
    Arb(f64),
    Noise { frac: f64, buy: bool, u: f64 },
}

pub struct Window {
    pool: usize,
    start: usize,
    events: Vec<(u64, Ev)>,
    rv: f64,
    end_price: f64,
    volatile: bool,
}

struct SplitMix(u64);
impl SplitMix {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
}

pub fn parse_market(text: &str) -> Vec<Dataset> {
    let mut out: Vec<Dataset> = Vec::new();
    for line in text.lines() {
        let f: Vec<&str> = line.split_whitespace().collect();
        if f.is_empty() {
            continue;
        }
        match f[0] {
            "pool" => out.push(Dataset { id: f[1].to_string(), fee_ref: f[2].parse().unwrap(), sizes: vec![], minutes: vec![] }),
            "sizes" => out.last_mut().unwrap().sizes = f[1..].iter().map(|s| s.parse().unwrap()).collect(),
            "m" => {
                let v: Vec<f64> = f[1..6].iter().map(|s| s.parse().unwrap()).collect();
                if v[..4].iter().all(|p| p.is_finite() && *p > 0.0) {
                    out.last_mut().unwrap().minutes.push(Minute { o: v[0], h: v[1], l: v[2], c: v[3], vf: v[4].max(0.0) });
                }
            }
            _ => {}
        }
    }
    out
}

/// Which windows to use: the most recent quarter of each pool is held out as a test set.
#[derive(Clone, Copy, PartialEq)]
pub enum Split {
    Train,
    Test,
    All,
}

pub fn build_windows(data: &[Dataset], split: Split) -> Vec<Window> {
    let mut all = Vec::new();
    for (pi, d) in data.iter().enumerate() {
        let n = d.minutes.len() / WIN;
        let held = (n / 4).max(1);
        let mut ws: Vec<Window> = Vec::new();
        for w in 0..n {
            let test = w + held >= n;
            if (split == Split::Train && test) || (split == Split::Test && !test) {
                continue;
            }
            let start = w * WIN;
            let p0 = d.minutes[start].o;
            let mut events = Vec::new();
            let mut rv = 0.0;
            let mut prev = p0;
            for (k, m) in d.minutes[start..start + WIN].iter().enumerate() {
                let base = k as u64 * spm();
                let path = if m.c >= m.o { [m.o, m.l, m.h, m.c] } else { [m.o, m.h, m.l, m.c] };
                let ticks = ticks();
                for (i, p) in path.iter().enumerate() {
                    events.push((base + ticks[i], Ev::Arb(p / p0)));
                }
                rv += (m.c / prev).ln().powi(2);
                prev = m.c;
                // Uninformed flow for this minute, drawn once and shared by every candidate.
                let budget = m.vf * NOISE_SHARE * M_MAX;
                if budget > 0.0 && !d.sizes.is_empty() {
                    let mut rng = SplitMix((pi as u64) << 40 ^ (start + k) as u64 ^ 0xE1D0_5000);
                    let mut trades = Vec::new();
                    let mut sum = 0.0;
                    while sum < budget && trades.len() < MAX_NOISE_PER_MIN {
                        let s = d.sizes[(rng.next() % d.sizes.len() as u64) as usize].min(budget - sum).max(1e-9);
                        sum += s;
                        trades.push(s);
                    }
                    let scale = if sum < budget { budget / sum } else { 1.0 };
                    for s in trades {
                        let slot = base + rng.next() % spm();
                        let buy = rng.next() & 1 == 1;
                        let u = rng.unit();
                        events.push((slot, Ev::Noise { frac: s * scale, buy, u }));
                    }
                }
            }
            events.sort_by_key(|e| e.0);
            let end_price = d.minutes[start + WIN - 1].c / p0;
            ws.push(Window { pool: pi, start, events, rv: rv.sqrt(), end_price, volatile: false });
        }
        let mut order: Vec<f64> = ws.iter().map(|w| w.rv).collect();
        order.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let median = if order.is_empty() { 0.0 } else { order[order.len() / 2] };
        for w in ws.iter_mut() {
            w.volatile = w.rv >= median;
        }
        all.extend(ws);
    }
    all
}

#[derive(Default, Clone, Copy)]
struct Stats {
    net_bps: f64,
    fee_bps: f64,
    noise_vol: f64,
    arb_vol: f64,
    swaps: u64,
    fee_sum_ppm: f64,
}

struct Trace {
    rows: Vec<[f64; 9]>,
}

fn fee_now(g: &Genome, p: &Pool, now: u64, dir: Dir) -> u32 {
    let s = decay(g.half_life, p.sig, now);
    fee_of(g, s.vol, s.drift, dir)
}

fn run_window(g: &Genome, w: &Window, fee_ref: f64, mut trace: Option<&mut Trace>) -> Stats {
    let mut pool = Pool { ra: R0, rb: R0, supply: R0, sig: Sig::default() };
    let tvl0 = 2.0 * R0 as f64;
    let mut st = Stats::default();
    let mut fees_val = 0.0;
    let mut cur = 1.0f64;
    let mut next_trace = 0usize;
    for &(slot, ev) in &w.events {
        match ev {
            Ev::Arb(p) => {
                cur = p;
                if let Some(t) = trace.as_deref_mut() {
                    let minute = (slot / spm()) as usize;
                    if minute >= next_trace && slot % spm() == 0 {
                        next_trace = minute + TRACE_EVERY;
                        let s = decay(g.half_life, pool.sig, slot);
                        let lp = pool.ra as f64 * p + pool.rb as f64;
                        let hold = R0 as f64 * p + R0 as f64;
                        t.rows.push([
                            minute as f64,
                            p,
                            pool.rb as f64 / pool.ra as f64,
                            fee_of(g, s.vol, s.drift, Dir::BToA) as f64,
                            fee_of(g, s.vol, s.drift, Dir::AToB) as f64,
                            s.vol as f64,
                            s.drift as f64,
                            fees_val / tvl0 * 1e4,
                            (lp - hold) / tvl0 * 1e4,
                        ]);
                    }
                }
                let (x, y) = (pool.ra as f64, pool.rb as f64);
                let q = y / x;
                let dir = if p > q { Dir::BToA } else { Dir::AToB };
                let f = fee_now(g, &pool, slot, dir) as f64 / 1e6;
                let (amt, profit) = match dir {
                    Dir::BToA => {
                        let e = (p * x * y * (1.0 - f)).sqrt() - y;
                        if e <= 0.0 {
                            continue;
                        }
                        let amt = e / (1.0 - f);
                        (amt, x * e / (y + e) * p - amt)
                    }
                    Dir::AToB => {
                        let e = (x * y * (1.0 - f) / p).sqrt() - x;
                        if e <= 0.0 {
                            continue;
                        }
                        let amt = e / (1.0 - f);
                        (amt, y * e / (x + e) - amt * p)
                    }
                };
                if profit <= ARB_MIN_PROFIT * (x * p + y) || amt < 1.0 {
                    continue;
                }
                if let Some(r) = swap(g, &pool, dir, amt as u64, 0, slot) {
                    let val = if dir == Dir::AToB { p } else { 1.0 };
                    fees_val += r.fee_amt as f64 * val;
                    st.arb_vol += amt * val / tvl0;
                    st.swaps += 1;
                    st.fee_sum_ppm += r.fee as f64;
                    pool = r.pool;
                }
            }
            Ev::Noise { frac, buy, u } => {
                let dir = if buy { Dir::BToA } else { Dir::AToB };
                let quote = frac * tvl0;
                let amt = if buy { quote } else { quote / cur };
                if amt < 1.0 {
                    continue;
                }
                // Routing: the trader compares the pool's all-in execution price with the market
                // (fee, any gap between pool and market price, and impact) against the reference
                // venue's fee plus the impact of a same-size pool at the market price.
                let Some(r) = swap(g, &pool, dir, amt as u64, 0, slot) else { continue };
                let depth = (pool.ra as f64 * cur + pool.rb as f64) / 2.0;
                let (premium, impact) = if buy {
                    ((amt / r.out as f64) / cur - 1.0, amt / depth)
                } else {
                    (1.0 - r.out as f64 / (amt * cur), amt * cur / depth)
                };
                let m = (1.0 - (premium - impact) / (fee_ref / 1e6)).exp().min(M_MAX);
                if u * M_MAX >= m {
                    continue;
                }
                {
                    let val = if dir == Dir::AToB { cur } else { 1.0 };
                    fees_val += r.fee_amt as f64 * val;
                    st.noise_vol += quote / tvl0;
                    st.swaps += 1;
                    st.fee_sum_ppm += r.fee as f64;
                    pool = r.pool;
                }
            }
        }
    }
    let p = w.end_price;
    let lp = pool.ra as f64 * p + pool.rb as f64;
    let hold = R0 as f64 * p + R0 as f64;
    let days = WIN as f64 / 1440.0;
    st.net_bps = (lp - hold) / tvl0 * 1e4 / days;
    st.fee_bps = fees_val / tvl0 * 1e4 / days;
    st.noise_vol /= days;
    st.arb_vol /= days;
    if let Some(t) = trace {
        let s = decay(g.half_life, pool.sig, WIN as u64 * spm());
        t.rows.push([
            WIN as f64,
            p,
            pool.rb as f64 / pool.ra as f64,
            fee_of(g, s.vol, s.drift, Dir::BToA) as f64,
            fee_of(g, s.vol, s.drift, Dir::AToB) as f64,
            s.vol as f64,
            s.drift as f64,
            fees_val / tvl0 * 1e4,
            (lp - hold) / tvl0 * 1e4,
        ]);
    }
    st
}

pub fn unhex(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if s.len() != 2 * GENOME_LEN {
        return None;
    }
    (0..GENOME_LEN).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()).collect()
}

fn num(v: f64) -> String {
    if v.is_finite() {
        format!("{:.4}", v)
    } else {
        "null".into()
    }
}

pub fn score_line(raw: &str, g: &Genome, data: &[Dataset], wins: &[Window]) -> String {
    let stats: Vec<Stats> = wins.iter().map(|w| run_window(g, w, data[w.pool].fee_ref, None)).collect();
    let mut pools = Vec::new();
    let mut total = 0.0;
    let (mut calm_all, mut vol_all) = (0.0, 0.0);
    for (pi, d) in data.iter().enumerate() {
        let idx: Vec<usize> = (0..wins.len()).filter(|&i| wins[i].pool == pi).collect();
        if idx.is_empty() {
            continue;
        }
        let mean = |f: &dyn Fn(&Stats) -> f64, sel: &dyn Fn(&Window) -> bool| {
            let v: Vec<f64> = idx.iter().filter(|&&i| sel(&wins[i])).map(|&i| f(&stats[i])).collect();
            if v.is_empty() {
                0.0
            } else {
                v.iter().sum::<f64>() / v.len() as f64
            }
        };
        let calm = mean(&|s| s.net_bps, &|w| !w.volatile);
        let volat = mean(&|s| s.net_bps, &|w| w.volatile);
        let score = 0.5 * calm + 0.5 * volat;
        total += score;
        calm_all += calm;
        vol_all += volat;
        let swaps: f64 = idx.iter().map(|&i| stats[i].swaps as f64).sum();
        let fee_avg: f64 = idx.iter().map(|&i| stats[i].fee_sum_ppm).sum::<f64>() / swaps.max(1.0);
        let wl: Vec<String> = idx.iter().map(|&i| num(stats[i].net_bps)).collect();
        pools.push(format!(
            "{{\"id\":\"{}\",\"score\":{},\"calm\":{},\"volatile\":{},\"fees\":{},\"noiseVol\":{},\"arbVol\":{},\"avgFee\":{},\"windows\":[{}]}}",
            d.id,
            num(score),
            num(calm),
            num(volat),
            num(mean(&|s| s.fee_bps, &|_| true)),
            num(mean(&|s| s.noise_vol, &|_| true)),
            num(mean(&|s| s.arb_vol, &|_| true)),
            num(fee_avg),
            wl.join(",")
        ));
    }
    let n = pools.len().max(1) as f64;
    format!(
        "{{\"genome\":\"{}\",\"score\":{},\"calm\":{},\"volatile\":{},\"pools\":[{}]}}",
        raw.trim(),
        num(total / n),
        num(calm_all / n),
        num(vol_all / n),
        pools.join(",")
    )
}


/// The trace mode: per pool, the calmest and the most volatile window, every genome run through
/// each, sampled every few minutes. One JSON object.
pub fn trace_json(data: &[Dataset], wins: &[Window], genomes: &[(String, Option<Genome>)]) -> String {
    // Showcase windows: per pool, the calmest and the most volatile.
    let mut show = Vec::new();
    for pi in 0..data.len() {
        let idx: Vec<usize> = (0..wins.len()).filter(|&i| wins[i].pool == pi).collect();
        if let (Some(&lo), Some(&hi)) = (
            idx.iter().min_by(|&&a, &&b| wins[a].rv.partial_cmp(&wins[b].rv).unwrap()),
            idx.iter().max_by(|&&a, &&b| wins[a].rv.partial_cmp(&wins[b].rv).unwrap()),
        ) {
            show.push((lo, "calm"));
            show.push((hi, "volatile"));
        }
    }
    let mut ws = Vec::new();
    for (i, kind) in show {
        let w = &wins[i];
        let mut runs = Vec::new();
        for (raw, g) in genomes {
            let Some(g) = g else { continue };
            let mut t = Trace { rows: Vec::new() };
            let st = run_window(g, w, data[w.pool].fee_ref, Some(&mut t));
            let rows: Vec<String> = t
                .rows
                .iter()
                .map(|r| format!("[{}]", r.iter().map(|v| num(*v)).collect::<Vec<_>>().join(",")))
                .collect();
            runs.push(format!(
                "{{\"genome\":\"{}\",\"net\":{},\"fees\":{},\"rows\":[{}]}}",
                raw,
                num(st.net_bps),
                num(st.fee_bps),
                rows.join(",")
            ));
        }
        ws.push(format!(
            "{{\"pool\":\"{}\",\"kind\":\"{}\",\"startMinute\":{},\"rv\":{},\"runs\":[{}]}}",
            data[w.pool].id,
            kind,
            w.start,
            num(w.rv),
            runs.join(",")
        ));
    }
    format!(
        "{{\"columns\":[\"minute\",\"price\",\"poolPrice\",\"feeBuy\",\"feeSell\",\"vol\",\"drift\",\"feesBps\",\"netBps\"],\"windows\":[{}]}}",
        ws.join(",")
    )
}
