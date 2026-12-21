//! calm-sim for the browser. No bindings library: the page writes one request into memory the
//! module allocates, calls `run`, and reads the answer back.
//!
//! Request (UTF-8 text):
//!   line 1   "score <train|test|all> <slots per minute>"  or  "trace <...> <...>"
//!   then     one genome per line, in hex
//!   then     a line "---" and the market text, the same format the command-line tool reads
//! Answer: what the command-line tool would print for the same input (one JSON line per genome for
//! score, one JSON object for trace), or a line starting "error: ".
use calm_sim::{build_windows, decode, parse_market, score_line, trace_json, unhex, Split, SLOTS_PER_MIN};

static mut OUT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len));
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    unsafe { (*std::ptr::addr_of!(OUT)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    unsafe { (*std::ptr::addr_of!(OUT)).len() }
}

fn answer(req: &str) -> Result<String, String> {
    let (head, market) = req.split_once("\n---\n").ok_or("no market")?;
    let mut lines = head.lines();
    let first: Vec<&str> = lines.next().ok_or("empty request")?.split_whitespace().collect();
    let [mode, split, spm] = first[..] else { return Err("bad first line".into()) };
    let spm: u64 = spm.parse().ok().filter(|n| (60..=6000).contains(n)).ok_or("slots per minute: 60 to 6000")?;
    SLOTS_PER_MIN.store(spm, std::sync::atomic::Ordering::Relaxed);
    let split = match split { "train" => Split::Train, "test" => Split::Test, _ => Split::All };
    let data = parse_market(market);
    let wins = build_windows(&data, split);
    let genomes: Vec<(String, Option<calm_sim::Genome>)> = lines
        .filter(|l| !l.trim().is_empty())
        .map(|l| (l.trim().to_string(), unhex(l).and_then(|b| decode(&b))))
        .collect();
    match mode {
        "score" => Ok(genomes
            .iter()
            .map(|(raw, g)| match g {
                Some(g) => score_line(raw, g, &data, &wins),
                None => format!("{{\"genome\":\"{}\",\"error\":\"invalid genome\"}}", raw),
            })
            .map(|l| l + "\n")
            .collect()),
        "trace" => Ok(trace_json(&data, &wins, &genomes) + "\n"),
        _ => Err("unknown mode".into()),
    }
}

/// Runs one request of `len` bytes at `ptr` (from `alloc`; freed here). 0 on success; the answer is
/// at out_ptr / out_len either way.
#[no_mangle]
pub unsafe extern "C" fn run(ptr: *mut u8, len: usize) -> u32 {
    let req = Vec::from_raw_parts(ptr, len, len);
    let (code, text) = match std::str::from_utf8(&req).map_err(|_| "not UTF-8".to_string()).and_then(answer) {
        Ok(t) => (0, t),
        Err(e) => (1, format!("error: {e}\n")),
    };
    *std::ptr::addr_of_mut!(OUT) = text.into_bytes();
    code
}
