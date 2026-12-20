//! Decode a ships recording (`.cs16`, from the Ships screen's "Record the signal") and print what it heard as tagged
//! NMEA lines, the same as the day's `.nmea` file; the ships it found go to stderr.
//! cargo run -p radio --release --example ais_tape -- <tape.cs16> > heard.nmea
//! Then `SQUELCH_SHIPS_REPLAY=heard.nmea ./run.sh sim` plays them into the Ships screen.
use radio::ais::{tape, Ais};

fn main() {
    let path = std::env::args().nth(1).expect("usage: ais_tape <tape.cs16>");
    let mut ais = Ais::new(tape::RATE);
    ais.keep_nmea(true);
    let path = std::path::Path::new(&path);
    // the tape's own clock, so a replay keeps the gaps between messages
    let mut at = tape::start_ms(path).unwrap_or_else(radio::ais::now_ms) as f64;
    let t = std::time::Instant::now();
    tape::read(path, 96_000, |b| {
        ais.process_at(b, tape::CENTER_HZ, at as u64);
        at += b.len() as f64 * 1000.0 / tape::RATE as f64;
        for l in ais.take_nmea() {
            println!("{l}");
        }
    })
    .expect("read the tape");
    let info = ais.info();
    eprintln!("{} messages, {} ships, in {:.1} s", info.heard, info.ships.len(), t.elapsed().as_secs_f64());
    for s in &info.ships {
        eprintln!("{:>9}  {:<20}  {:>5.1} dB  {} messages", s.mmsi, s.name.as_deref().unwrap_or("-"), s.power_db, s.messages);
    }
}
