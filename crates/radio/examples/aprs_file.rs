//! Read a recording (8-bit I/Q) with the APRS decoder and print every station heard.
//! cargo run -p radio --release --example aprs_file -- <file.u8> [rate] [centre MHz]

use radio::aprs::{msg, phy::Channel, CENTER_HZ, CHANNEL_HZ};
use radio::dsp::u8_to_iq;

fn main() {
    let mut args = std::env::args().skip(1);
    let raw = std::fs::read(args.next().expect("a file")).expect("readable");
    let rate: u32 = args.next().and_then(|a| a.parse().ok()).unwrap_or(2_400_000);
    let centre = args.next().and_then(|a| a.parse::<f64>().ok()).map_or(CENTER_HZ, |m| m * 1e6);
    let mut ch = Channel::new(CHANNEL_HZ - centre, rate);
    let (mut iq, mut out) = (Vec::new(), Vec::new());
    let (mut read, mut frames, mut bad) = (0usize, 0, 0);
    let t = std::time::Instant::now();
    for block in raw.chunks(131_072) {
        iq.clear();
        u8_to_iq(block, &mut iq);
        ch.process(&iq, &mut out);
        read += block.len() / 2;
        for f in out.drain(..) {
            frames += 1;
            let at = read as f64 / rate as f64;
            match msg::parse(&f.bytes) {
                Some(p) => println!("{at:6.1} s {:5.1} dB {:?}", f.power_db, p),
                None => bad += 1,
            }
        }
    }
    println!("{frames} frames, {bad} not APRS, {:.0} s of recording in {:.2} s", read as f64 / rate as f64, t.elapsed().as_secs_f64());
}
