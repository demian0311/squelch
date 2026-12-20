//! A recording of the two AIS channels, small enough to keep an hour at sea, for testing the decoder at home.
//!
//! The capture is moved so 162.000 MHz sits at 0 Hz and cut to `RATE`: both channels (±25 kHz) with room. Samples
//! are 16-bit little-endian I then Q (`.cs16`), scaled by `SCALE`. The file name says the centre and rate. About
//! 1.4 GB an hour.

use crate::dsp::{Decimate, Mixer, C32};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

pub const CENTER_HZ: f64 = 162_000_000.0;
/// A multiple of the decoder's 48 kHz, so a tape replays straight into `Ais::new(RATE)`.
pub const RATE: u32 = 96_000;
/// Channel B's far edge is 25 + 7 kHz out; what aliases from past `STOP_HZ` folds below `PASS_HZ`, outside both.
const PASS_HZ: f32 = 34_000.0;
const STOP_HZ: f32 = 62_000.0;
/// Full scale of the 8-bit capture is about 1.0; room above it for a loud burst after filtering.
const SCALE: f32 = 16_384.0;
pub const BYTES_PER_HOUR: u64 = RATE as u64 * 4 * 3_600;
/// A tape stops by itself here (about 3 hours), so a forgotten one cannot fill the disk.
pub const MAX_BYTES: u64 = 4_000_000_000;

pub struct Tape {
    path: PathBuf,
    out: BufWriter<File>,
    in_rate: u32,
    center: f64,
    mixer: Mixer,
    filter: Decimate<C32>,
    buf: Vec<C32>,
    raw: Vec<u8>,
    bytes: u64,
}

impl Tape {
    /// A new tape in `dir`, named for the time it starts.
    pub fn start(dir: &Path, in_rate: u32, at_ms: u64) -> std::io::Result<Tape> {
        std::fs::create_dir_all(dir)?;
        let secs = at_ms / 1000;
        let name = format!("ais-{}T{:02}{:02}{:02}Z-162.000MHz-96k.cs16", crate::airlog::day_name(at_ms), secs / 3600 % 24, secs / 60 % 60, secs % 60);
        let path = dir.join(name);
        let out = BufWriter::with_capacity(1 << 20, File::create(&path)?);
        Ok(Tape { path, out, in_rate, center: f64::NAN, mixer: Mixer::new(0.0, in_rate as f64), filter: Self::filter(in_rate), buf: Vec::new(), raw: Vec::new(), bytes: 0 })
    }

    fn filter(in_rate: u32) -> Decimate<C32> {
        Decimate::new(in_rate as f32, PASS_HZ, STOP_HZ, (in_rate / RATE) as usize)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn bytes(&self) -> u64 {
        self.bytes
    }

    /// Whether it has reached `MAX_BYTES`.
    pub fn full(&self) -> bool {
        self.bytes >= MAX_BYTES
    }

    /// Feed a block of the capture centred on `center` Hz.
    pub fn process(&mut self, iq: &[C32], center: f64) -> std::io::Result<()> {
        if self.full() {
            return Ok(());
        }
        if center != self.center {
            self.center = center;
            self.mixer.set(CENTER_HZ - center, self.in_rate as f64);
        }
        self.buf.clear();
        self.filter.process_mixed(iq, &mut self.mixer, &mut self.buf);
        self.raw.clear();
        for s in &self.buf {
            for v in [s.re, s.im] {
                self.raw.extend_from_slice(&((v * SCALE).clamp(-32_768.0, 32_767.0) as i16).to_le_bytes());
            }
        }
        self.out.write_all(&self.raw)?;
        self.bytes += self.raw.len() as u64;
        Ok(())
    }

    pub fn finish(mut self) -> std::io::Result<PathBuf> {
        self.out.flush()?;
        Ok(self.path)
    }
}

/// A tape read back in blocks of about `block` samples, centred on `CENTER_HZ` at `RATE`.
/// When a tape started, in Unix ms, from the name `Tape::start` gave it.
pub fn start_ms(path: &Path) -> Option<u64> {
    let name = path.file_name()?.to_str()?;
    let t = name.strip_prefix("ais-")?.get(..17)?; // 2026-12-20T004640
    let n = |r: std::ops::Range<usize>| t.get(r)?.parse::<i64>().ok();
    let days = crate::playback::days_from_civil(n(0..4)?, n(5..7)?, n(8..10)?);
    let secs = days * 86_400 + n(11..13)? * 3600 + n(13..15)? * 60 + n(15..17)?;
    u64::try_from(secs * 1000).ok()
}

pub fn read(path: &Path, block: usize, mut each: impl FnMut(&[C32])) -> std::io::Result<()> {
    let mut r = BufReader::new(File::open(path)?);
    let mut raw = vec![0u8; block * 4];
    let mut iq = Vec::with_capacity(block);
    loop {
        let mut n = 0;
        while n < raw.len() {
            match r.read(&mut raw[n..])? {
                0 => break,
                k => n += k,
            }
        }
        iq.clear();
        iq.extend(raw[..n - n % 4].chunks_exact(4).map(|c| {
            C32::new(i16::from_le_bytes([c[0], c[1]]) as f32 / SCALE, i16::from_le_bytes([c[2], c[3]]) as f32 / SCALE)
        }));
        if !iq.is_empty() {
            each(&iq);
        }
        if n < raw.len() {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ais::{phy, Ais, CHANNELS_HZ};
    use crate::engine::SAMPLE_RATE;

    /// A ship sent on both channels at the Ships screen's centre, taped, and the tape decoded at 96 kHz.
    #[test]
    fn a_tape_name_gives_its_start() {
        let at = 1_797_727_600_000; // 2026-12-20 00:46:40 UTC
        let dir = std::env::temp_dir().join(format!("squelch-tape-name-{}", std::process::id()));
        let t = Tape::start(&dir, 2_400_000, at).unwrap();
        assert!(t.path().ends_with("ais-2026-12-20T004640Z-162.000MHz-96k.cs16"), "{}", t.path().display());
        assert_eq!(start_ms(t.path()), Some(at));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_tape_decodes_the_ships_it_heard() {
        let capture_center = crate::ais::CENTER_HZ;
        let bytes = crate::ais::msg::position_a(999_000_101, 0, 12.0, 20.5, -87.0, 90.0, 90);
        let rate = SAMPLE_RATE as usize;
        let n = rate * 4 / 10;
        // noise first, for the decoder's noise floor, then the message on A and a little later on B
        let mut iq = phy::tests::noise(n, 0.03, 7);
        for (k, hz) in CHANNELS_HZ.iter().enumerate() {
            let mut level = false;
            phy::tests::gmsk(&mut iq, rate as f64, hz - capture_center, rate / 5 + k * 60_000, &phy::nrzi(&phy::on_air(&bytes), &mut level), 0.05);
        }
        let dir = std::env::temp_dir().join(format!("squelch-tape-{}", std::process::id()));
        let mut tape = Tape::start(&dir, SAMPLE_RATE, 0).unwrap();
        for block in iq.chunks(65_536) {
            tape.process(block, capture_center).unwrap();
        }
        assert_eq!(tape.bytes(), (n / (SAMPLE_RATE / RATE) as usize * 4) as u64);
        let path = tape.finish().unwrap();
        assert!(path.file_name().unwrap().to_str().unwrap().ends_with("Z-162.000MHz-96k.cs16"));
        let mut ais = Ais::new(RATE);
        read(&path, 4_096, |b| ais.process(b, CENTER_HZ)).unwrap();
        let info = ais.info();
        assert_eq!(info.channels.len(), 2);
        assert_eq!(info.heard, 2, "one message on each channel");
        assert_eq!(info.ships[0].mmsi, 999_000_101);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
