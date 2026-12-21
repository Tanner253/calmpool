//! Differential test: random inputs through the Rust core and the Lean reference executable
//! (`proofs/.lake/build/bin/calmref`), compared line by line. Any mismatch fails the run.
//!
//! Usage: calm-difftest [--scale N] [--seed S] [--lean PATH] [--json OUT] [--genome HEX]...
//! `--scale 1` runs about 4.3 million cases. Each `--genome` (80 bytes, hex) is a fee rule the fee,
//! swap and liquidity cases also draw on, about one case in three: the launch rules, by name.
use calm_core::genome::{decode, encode, Genome, Point};
use calm_core::{fee_of, gov, pool, wots, Dir, Pool, Sig, MAX_FEE, MIN_FEE, SIG_CAP};
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::Instant;

/// How many rules at the front of the valid pool came from `--genome`.
static FIXED: OnceLock<usize> = OnceLock::new();

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: u64) -> u64 {
        if n == 0 {
            0
        } else {
            self.next() % n
        }
    }
    fn range(&mut self, lo: u64, hi: u64) -> u64 {
        lo + self.below(hi - lo + 1)
    }
    fn chance(&mut self, pct: u64) -> bool {
        self.below(100) < pct
    }
    /// Log-uniform over [1, 2^bits), with edges mixed in.
    fn logu(&mut self, bits: u32) -> u64 {
        match self.below(20) {
            0 => 0,
            1 => 1,
            2 => {
                if bits >= 64 {
                    u64::MAX
                } else {
                    (1u64 << bits) - 1
                }
            }
            _ => {
                let b = self.range(1, bits as u64) as u32;
                let top = if b >= 64 { u64::MAX } else { (1u64 << b) - 1 };
                self.below(top) + 1
            }
        }
    }
    fn signal(&mut self) -> u32 {
        match self.below(6) {
            0 => 0,
            1 => SIG_CAP,
            2 => self.below(u32::MAX as u64 + 1) as u32,
            _ => self.below(SIG_CAP as u64 + 1) as u32,
        }
    }
    fn drift(&mut self) -> i32 {
        match self.below(6) {
            0 => 0,
            1 => i32::MIN,
            2 => self.next() as i32,
            _ => self.range(0, 2 * SIG_CAP as u64) as i64 as i32 - SIG_CAP as i32,
        }
    }
}

fn curve(r: &mut Rng, mono: bool) -> [Point; 4] {
    let mut xs = [0u32; 4];
    let cap = if r.chance(70) { 5_000 } else { SIG_CAP };
    loop {
        for x in xs.iter_mut() {
            *x = r.below(cap as u64 + 1) as u32;
        }
        xs.sort();
        if r.chance(5) || xs.windows(2).all(|w| w[0] < w[1]) {
            break;
        }
    }
    let mut ys = [0u32; 4];
    for y in ys.iter_mut() {
        *y = r.below(MAX_FEE as u64 + 1) as u32;
    }
    if mono {
        ys.sort();
    }
    let mut c = [Point::default(); 4];
    for i in 0..4 {
        c[i] = Point { x: xs[i], y: ys[i] };
    }
    c
}

/// A random genome, valid most of the time, with occasional out-of-envelope fields.
fn genome_bytes(r: &mut Rng) -> Vec<u8> {
    let fmin = r.range(MIN_FEE as u64, 20_000) as u32;
    let (mv, md) = (r.chance(60), r.chance(60));
    let g = Genome {
        rebate: if r.chance(95) { r.below(101) as u8 } else { r.below(256) as u8 },
        fee_min: if r.chance(97) { fmin } else { r.below(200) as u32 },
        fee_max: if r.chance(97) { r.range(fmin as u64, MAX_FEE as u64) as u32 } else { r.next() as u32 },
        half_life: if r.chance(97) { r.range(10, 216_000) as u32 } else { r.below(1 << 20) as u32 },
        vol: curve(r, mv),
        drift: curve(r, md),
    };
    let mut b = encode(&g).to_vec();
    if r.chance(3) {
        let i = r.below(80) as usize;
        b[i] = r.below(256) as u8;
    }
    if r.chance(1) {
        b.truncate(r.below(80) as usize);
    }
    b
}

fn hex(b: &[u8]) -> String {
    if b.is_empty() {
        return "-".into();
    }
    b.iter().map(|x| format!("{:02x}", x)).collect()
}

fn pts(c: &[Point; 4]) -> String {
    c.iter().map(|p| format!("{} {}", p.x, p.y)).collect::<Vec<_>>().join(" ")
}

fn dir_of(r: &mut Rng) -> (Dir, u8) {
    if r.chance(50) {
        (Dir::AToB, 0)
    } else {
        (Dir::BToA, 1)
    }
}

/// One case: the command for Lean and the answer Rust gives.
fn case(kind: char, r: &mut Rng, valid_pool: &mut Vec<Vec<u8>>) -> (String, String) {
    match kind {
        'D' => {
            let b = genome_bytes(r);
            let out = match decode(&b) {
                None => "none".to_string(),
                Some(g) => format!(
                    "some {} {} {} {} {} {}",
                    g.rebate, g.fee_min, g.fee_max, g.half_life, pts(&g.vol), pts(&g.drift)
                ),
            };
            if decode(&b).is_some() && valid_pool.len() < 4096 {
                valid_pool.push(b.clone());
            }
            (format!("D {}", hex(&b)), out)
        }
        'F' => {
            let b = pick_genome(r, valid_pool);
            let (v, d) = (r.signal(), r.drift());
            let (dir, dn) = dir_of(r);
            let out = match decode(&b) {
                None => "none".into(),
                Some(g) => fee_of(&g, v, d, dir).to_string(),
            };
            (format!("F {} {} {} {}", hex(&b), v, d, dn), out)
        }
        'Y' => {
            let hl = if r.chance(90) { r.range(10, 216_000) as u32 } else { r.below(20) as u32 };
            let s = Sig { vol: r.signal(), drift: r.drift(), anchor: r.logu(62) };
            let now = if r.chance(50) { s.anchor.saturating_add(r.logu(40)) } else { r.logu(62) };
            let o = pool::decay(hl, s, now);
            (format!("Y {} {} {} {} {}", hl, s.vol, s.drift, s.anchor, now), format!("{} {} {}", o.vol, o.drift, o.anchor))
        }
        'S' => {
            let b = pick_genome(r, valid_pool);
            let p = rand_pool(r);
            let (dir, dn) = dir_of(r);
            let x = if dn == 0 { p.ra } else { p.rb };
            let amt = match r.below(4) {
                0 => r.logu(64),
                _ => {
                    // a fraction of the input reserve, the realistic case
                    let frac = r.range(1, 1_000_000);
                    ((x as u128 * frac as u128 / 10_000_000) as u64).max(1)
                }
            };
            let min_out = if r.chance(80) { 0 } else { r.logu(64) };
            let now = if r.chance(70) { p.sig.anchor.saturating_add(r.logu(30)) } else { r.logu(62) };
            let out = match decode(&b) {
                None => "none".into(),
                Some(g) => match pool::swap(&g, &p, dir, amt, min_out, now) {
                    None => "none".into(),
                    Some(s) => format!(
                        "{} {} {} {} {} {} {} {} {}",
                        s.pool.ra, s.pool.rb, s.pool.supply, s.pool.sig.vol, s.pool.sig.drift, s.pool.sig.anchor, s.out, s.fee_amt, s.fee
                    ),
                },
            };
            (
                format!(
                    "S {} {} {} {} {} {} {} {} {} {} {}",
                    hex(&b), p.ra, p.rb, p.supply, p.sig.vol, p.sig.drift, p.sig.anchor, dn, amt, min_out, now
                ),
                out,
            )
        }
        'A' => {
            let p = rand_pool(r);
            let p = if r.chance(15) { Pool { supply: 0, ..p } } else { p };
            let (ma, mb) = if r.chance(50) { (r.logu(64), r.logu(64)) } else { (r.logu(40), r.logu(40)) };
            let ms = if r.chance(80) { 0 } else { r.logu(64) };
            let out = match pool::add_liquidity(&p, ma, mb, ms) {
                None => "none".into(),
                Some(a) => format!("{} {} {} {} {} {}", a.pool.ra, a.pool.rb, a.pool.supply, a.a_in, a.b_in, a.shares),
            };
            (format!("A {} {} {} {} {} {}", p.ra, p.rb, p.supply, ma, mb, ms), out)
        }
        'R' => {
            let p = rand_pool(r);
            let sh = match r.below(3) {
                0 => r.logu(64),
                _ => r.below(p.supply.saturating_add(1)),
            };
            let (mna, mnb) = if r.chance(80) { (0, 0) } else { (r.logu(64), r.logu(64)) };
            let out = match pool::remove_liquidity(&p, sh, mna, mnb) {
                None => "none".into(),
                Some(x) => format!("{} {} {} {} {}", x.pool.ra, x.pool.rb, x.pool.supply, x.a_out, x.b_out),
            };
            (format!("R {} {} {} {} {} {}", p.ra, p.rb, p.supply, sh, mna, mnb), out)
        }
        'Q' => {
            let n: u128 = match r.below(4) {
                0 => r.logu(64) as u128,
                1 => u128::MAX - r.below(1000) as u128,
                _ => (r.logu(64) as u128) * (r.logu(64) as u128),
            };
            (format!("Q {}", n), pool::isqrt(n).to_string())
        }
        'P' => {
            // quantum-safe propose: the Ed25519 checks, then a WOTS+ signature under the committed key
            // (program 0x11…, pool 0x22…, generation 7 on both sides), valid or broken in one way
            let auth = r.range(1, 5);
            let signer = if r.chance(80) { auth } else { r.range(0, 5) };
            let now = r.logu(50);
            let tl = r.range(1, 1 << 20);
            let b = pick_genome(r, valid_pool);
            let cert: Vec<u8> = (0..if r.chance(95) { 32 } else { r.below(40) }).map(|_| r.below(256) as u8).collect();
            let master: Vec<u8> = (0..32).map(|_| r.below(256) as u8).collect();
            let k = r.below(1000) as u32;
            let key = wots::testing::key::<wots::Soft>(&master, k);
            let mut next: Vec<u8> = wots::testing::key::<wots::Soft>(&master, k + 1).to_vec();
            match r.below(12) {
                0 => next = vec![0u8; 32],
                1 => next.truncate(31),
                _ => {}
            }
            let (pid, pool_id) = ([0x11u8; 32], [0x22u8; 32]);
            let gen_signed = if r.chance(92) { 8 } else { 9 };
            let msg_next: [u8; 32] = if next.len() == 32 { next.clone().try_into().unwrap() } else { [0u8; 32] };
            let genome80: [u8; 80] = if b.len() == 80 { b.clone().try_into().unwrap() } else { [0u8; 80] };
            let cert32: [u8; 32] = if cert.len() == 32 { cert.clone().try_into().unwrap() } else { [0u8; 32] };
            let m = wots::proposal_message(&pid, &pool_id, gen_signed, &genome80, &cert32, &msg_next);
            let mut sig = wots::testing::sign::<wots::Soft>(&master, k, &m).to_vec();
            match r.below(10) {
                0 => { let i = r.below(sig.len() as u64) as usize; sig[i] ^= 1 << r.below(8); }
                1 => sig.truncate(r.below(sig.len() as u64) as usize),
                _ => {}
            }
            let have_key = r.chance(95);
            let wrong_key = r.chance(5);
            let committed = if wrong_key { wots::testing::key::<wots::Soft>(&master, k + 2) } else { key };
            let mut scratch = sig.clone();
            let out = match gov::propose_pq::<_, wots::Soft>(&auth, Some(&signer), now, tl, &b, &cert, &next, if have_key { Some(&committed) } else { None }, &mut scratch, &pid, &pool_id, 7) {
                None => "none".into(),
                Some(eta) => format!("pending {} {} 1", eta, hex(&next)),
            };
            let kh = if have_key { hex(&committed) } else { "-".to_string() };
            let nh = if next.is_empty() { "-".to_string() } else { hex(&next) };
            let sh = if sig.is_empty() { "-".to_string() } else { hex(&sig) };
            let ch = if cert.is_empty() { "-".to_string() } else { hex(&cert) };
            (format!("P {} {} {} {} {} {} {} {} {}", auth, signer, now, tl, hex(&b), ch, nh, kh, sh), out)
        }
        'T' => {
            let auth = r.range(1, 4);
            let signer = r.range(0, 4);
            let now = r.logu(50);
            let eta: Option<u64> = if r.chance(15) { None } else if r.chance(50) { Some(now.saturating_sub(r.below(3))) } else { Some(r.logu(50)) };
            let out = if gov::may_activate(&auth, Some(&signer), now, eta) { "ok 8".to_string() } else { "none".to_string() };
            let es = match eta {
                None => "-1".to_string(),
                Some(e) => e.to_string(),
            };
            (format!("T {} {} {} {}", auth, signer, now, es), out)
        }
        'C' => {
            let auth = r.range(1, 3);
            let signer = r.range(0, 3);
            let pend = r.chance(70);
            let out = if gov::may_cancel(&auth, Some(&signer), pend) { "ok" } else { "none" };
            (format!("C {} {} {}", auth, signer, pend as u8), out.to_string())
        }
        _ => unreachable!(),
    }
}

fn pick_genome(r: &mut Rng, pool: &[Vec<u8>]) -> Vec<u8> {
    let fixed = *FIXED.get().unwrap_or(&0);
    if fixed > 0 && r.chance(33) {
        return pool[r.below(fixed as u64) as usize].clone();
    }
    if !pool.is_empty() && r.chance(85) {
        pool[r.below(pool.len() as u64) as usize].clone()
    } else {
        genome_bytes(r)
    }
}

fn rand_pool(r: &mut Rng) -> Pool {
    let ra = r.logu(64);
    let rb = if r.chance(50) { r.logu(64) } else { ra.saturating_mul(r.range(1, 1000)).max(1) };
    let supply = match r.below(4) {
        0 => r.logu(64),
        _ => (ra as u128 * rb as u128).isqrt().min(u64::MAX as u128) as u64,
    };
    Pool { ra, rb, supply, sig: Sig { vol: r.signal(), drift: r.drift(), anchor: r.logu(40) } }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let get = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let scale: f64 = get("--scale").map(|s| s.parse().unwrap()).unwrap_or(1.0);
    let seed: u64 = get("--seed").map(|s| s.parse().unwrap()).unwrap_or(0xE1D05);
    let exe = if cfg!(windows) { "calmref.exe" } else { "calmref" };
    let lean = get("--lean").unwrap_or_else(|| format!("proofs/.lake/build/bin/{}", exe));
    let json_out = get("--json");

    let plan: [(char, &str, f64); 10] = [
        ('D', "decode", 500_000.0),
        ('F', "fee", 700_000.0),
        ('Y', "decay", 400_000.0),
        ('S', "swap", 2_000_000.0),
        ('A', "add liquidity", 300_000.0),
        ('R', "remove liquidity", 300_000.0),
        ('Q', "isqrt", 50_000.0),
        ('P', "propose", 1_500.0),
        ('T', "activate", 20_000.0),
        ('C', "cancel", 10_000.0),
    ];

    let mut child = Command::new(&lean)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap_or_else(|e| panic!("cannot start {}: {}", lean, e));
    let mut stdin = Some(child.stdin.take().unwrap());
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut rng = Rng(seed);
    let mut valid_pool: Vec<Vec<u8>> = Vec::new();
    for (i, a) in args.iter().enumerate() {
        if a == "--genome" {
            let h = args.get(i + 1).expect("--genome needs 80 bytes of hex");
            let b: Vec<u8> = (0..h.len()).step_by(2).map(|j| u8::from_str_radix(&h[j..j + 2], 16).expect("--genome: not hex")).collect();
            assert!(decode(&b).is_some(), "--genome {} does not decode", h);
            valid_pool.push(b);
        }
    }
    FIXED.set(valid_pool.len()).unwrap();
    let mut results = Vec::new();
    let t0 = Instant::now();
    let mut total = 0u64;
    let mut failures = 0u64;

    for (kind, name, base) in plan {
        let n = (base * scale).max(1.0) as usize;
        let mut done = 0usize;
        let mut some_count = 0usize;
        let mut kind_fail = 0u64;
        while done < n {
            let chunk = (n - done).min(50_000);
            let mut cmds = String::with_capacity(chunk * 120);
            let mut expect = Vec::with_capacity(chunk);
            for _ in 0..chunk {
                let (c, e) = case(kind, &mut rng, &mut valid_pool);
                cmds.push_str(&c);
                cmds.push('\n');
                expect.push((c, e));
            }
            // the reference buffers its output; ask it to flush at the end of each chunk
            cmds.push_str("!\n");
            let mut w = stdin.take().unwrap();
            let writer = std::thread::spawn(move || {
                w.write_all(cmds.as_bytes()).unwrap();
                w.flush().unwrap();
                w
            });
            let mut line = String::new();
            for (cmd, want) in &expect {
                line.clear();
                stdout.read_line(&mut line).unwrap();
                let got = line.trim_end();
                if got != want {
                    kind_fail += 1;
                    if kind_fail <= 5 {
                        eprintln!("MISMATCH [{}]\n  cmd:  {}\n  rust: {}\n  lean: {}", name, cmd, want, got);
                    }
                }
                if want != "none" {
                    some_count += 1;
                }
            }
            stdin = Some(writer.join().unwrap());
            done += chunk;
        }
        total += n as u64;
        failures += kind_fail;
        println!("{:<17} {:>9} cases  {:>9} succeed  {:>9} rejected  mismatches {}", name, n, some_count, n - some_count, kind_fail);
        results.push(format!(
            "{{\"op\":\"{}\",\"cases\":{},\"succeed\":{},\"rejected\":{},\"mismatches\":{}}}",
            name, n, some_count, n - some_count, kind_fail
        ));
    }
    drop(stdin);
    let _ = child.wait();
    let secs = t0.elapsed().as_secs_f64();
    println!("total {} cases in {:.1}s, {} mismatches (seed {})", total, secs, failures, seed);
    if let Some(path) = json_out {
        let body = format!(
            "{{\"total\":{},\"mismatches\":{},\"seconds\":{:.1},\"seed\":{},\"ops\":[{}]}}\n",
            total, failures, secs, seed, results.join(",")
        );
        std::fs::write(path, body).unwrap();
    }
    if failures > 0 {
        std::process::exit(1);
    }
}
