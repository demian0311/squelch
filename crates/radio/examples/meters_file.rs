//! Read the utility meters in a raw 8-bit I/Q recording (`iq_dump`) and time it. Meter numbers stay out of the output
//! unless asked for.
//! cargo run -p radio --release --example meters_file -- <file.u8> [channels overlap] [--numbers]

use radio::dsp::u8_to_iq;
use radio::engine::SAMPLE_RATE;
use radio::meters::{Meters, CHANNELS, OVERLAP};
use std::collections::BTreeMap;
use std::io::Read;
use std::time::Instant;

fn main() -> std::io::Result<()> {
    let (flags, args): (Vec<String>, Vec<String>) = std::env::args().skip(1).partition(|a| a.starts_with("--"));
    let arg = |i: usize, or: usize| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(or);
    let mut file = std::fs::File::open(&args[0])?;
    let mut m = Meters::with(SAMPLE_RATE, arg(1, CHANNELS), arg(2, OVERLAP));
    let (mut raw, mut iq) = (vec![0u8; 131_072], Vec::new());
    let mut by = BTreeMap::<(bool, u32), Vec<(f64, u32, f32)>>::new();
    let (mut samples, mut spent) = (0, 0.0);
    while file.read_exact(&mut raw).is_ok() {
        samples += raw.len() / 2;
        u8_to_iq(&raw, &mut iq);
        let t = Instant::now();
        m.process(&iq, |r, at, db, _| by.entry((r.plus, r.number)).or_default().push((at, r.reading, db)));
        spent += t.elapsed().as_secs_f64();
    }
    let secs = samples as f64 / SAMPLE_RATE as f64;
    let plus = by.keys().filter(|k| k.0).count();
    let once = by.values().filter(|v| v.len() == 1).count();
    println!(
        "{secs:.0} s of capture: {} messages from {} meters ({plus} SCM+, {} SCM; {once} heard once) in {spent:.1} s, {:.1}% of real time",
        by.values().map(Vec::len).sum::<usize>(),
        by.len(),
        by.len() - plus,
        spent / secs * 100.0
    );
    let rose = by.values().filter(|v| v[v.len() - 1].1 > v[0].1).count();
    let fell = by.values().filter(|v| v[v.len() - 1].1 < v[0].1).count();
    println!("readings: {rose} rose, {fell} fell, the rest held");
    if flags.iter().any(|f| f == "--numbers") {
        for ((plus, number), v) in &by {
            println!("{} {number}: {v:.1?}", if *plus { "SCM+" } else { "SCM " });
        }
    }
    Ok(())
}
