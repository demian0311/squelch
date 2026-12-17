//! Utility meters: the short readings gas, water and power meters send on 902–928 MHz, in Itron's SCM and SCM+ formats.
//!
//! Both are on-off keyed, Manchester coded, at `CHIP_HZ` chips a second, and a meter hops, so a message can be on any
//! frequency. The capture is split into `CHANNELS` channels and every one is searched all the time: in a narrow channel
//! a weak meter stands above the noise, and two meters talking at once on different frequencies are both read.

use crate::dsp::{DcRemove, C32};
use rustfft::{Fft, FftPlanner};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Capture centre that hears the most meters.
pub const CENTER_HZ: f64 = 912_600_000.0;
const CHIP_HZ: f64 = 32_768.0;
/// Channels across the capture, and the filter's length in channels' worth of samples: 2 gives a channel as wide as their spacing.
pub const CHANNELS: usize = 24;
pub const OVERLAP: usize = 2;
/// Capture samples per power sample: about 9 to a chip at 2.4 Msps.
const HOP: usize = 8;
/// Power samples searched at a time, per channel.
const CHUNK: usize = 24_576;
const SCM_SYNC: (u32, usize) = (0x1F2A60, 21);
const PLUS_SYNC: (u32, usize) = (0x16A31E, 24);
const PLUS_BITS: usize = 128;
const SCM_BITS: usize = 96;
/// The same meter decoded again this soon is the same message, heard in a neighbouring channel.
const SAME_SECS: f64 = 0.05;
/// How far a message's bits must stand from noise, 0–1 (`Scan::stand`): below this a passing checksum is chance.
const MIN_CLEAR: f32 = 0.4;
/// A status carries the messages of this long; the page keeps its own list.
const SEND_FOR: Duration = Duration::from_secs(10);
const KEEP: usize = 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Gas,
    Water,
    Electric,
    Unknown,
}

/// The low four bits of a message's type say what is metered.
fn kind(ty: u8) -> Kind {
    match ty & 15 {
        0 | 1 | 2 | 9 | 12 => Kind::Gas,
        3 | 11 | 13 => Kind::Water,
        4 | 5 | 7 | 8 => Kind::Electric,
        _ => Kind::Unknown,
    }
}

/// What one message says.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Read {
    pub number: u32,
    pub kind: Kind,
    /// The running total on the meter, in the meter's own unit.
    pub reading: u32,
    /// Sent as SCM+, not SCM.
    pub plus: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Message {
    /// Counts up from 1 for each message decoded since decoding started.
    pub id: u64,
    /// When it was decoded, Unix milliseconds.
    pub at_ms: u64,
    pub number: u32,
    pub kind: Kind,
    pub reading: u32,
    /// The message's power over the silence between its pulses, dB.
    pub snr_db: f32,
}

#[derive(Clone, Debug, Serialize)]
pub struct Info {
    /// Messages decoded in the last `SEND_FOR`, newest last.
    pub messages: Vec<Message>,
    /// Messages decoded since decoding started.
    pub heard: u64,
}

fn crc16(data: &[u8], poly: u16, init: u16) -> u16 {
    data.iter().fold(init, |mut c, b| {
        c ^= (*b as u16) << 8;
        for _ in 0..8 {
            c = if c & 0x8000 != 0 { c << 1 ^ poly } else { c << 1 };
        }
        c
    })
}

fn parse_plus(w: &[u8; 16]) -> Option<Read> {
    if crc16(&w[2..14], 0x1021, 0x0971) != u16::from_be_bytes([w[14], w[15]]) {
        return None;
    }
    let word = |i: usize| u32::from_be_bytes([w[i], w[i + 1], w[i + 2], w[i + 3]]);
    Some(Read { number: word(4), kind: kind(w[3]), reading: word(8), plus: true })
}

fn parse_scm(w: &[u8; 16]) -> Option<Read> {
    if w[2..12].iter().all(|b| *b == 0) || crc16(&w[2..12], 0x6F63, 0) != 0 {
        return None;
    }
    let number = ((w[2] & 6) as u32) << 23 | u32::from_be_bytes([0, w[7], w[8], w[9]]);
    Some(Read { number, kind: kind(w[3] >> 2), reading: u32::from_be_bytes([0, w[4], w[5], w[6]]), plus: false })
}

/// Splits the capture into channels and keeps each one's power, one value per `HOP` samples.
struct Split {
    channels: usize,
    /// The window, every other run of `channels` samples negated: with `turn`, that moves the channels half a step, so
    /// none sits on the capture's centre.
    taps: Vec<f32>,
    turn: Vec<C32>,
    fft: Arc<dyn Fft<f32>>,
    scratch: Vec<C32>,
    tail: Vec<C32>,
    folded: Vec<C32>,
}

impl Split {
    fn new(channels: usize, overlap: usize) -> Self {
        let len = channels * overlap;
        let tau = std::f32::consts::TAU;
        let taps = (0..len)
            .map(|n| (0.5 - 0.5 * (tau * (n as f32 + 0.5) / len as f32).cos()) * if n / channels % 2 == 0 { 1.0 } else { -1.0 })
            .collect();
        let turn = (0..channels).map(|n| C32::from_polar(1.0, -0.5 * tau * n as f32 / channels as f32)).collect();
        let fft = FftPlanner::new().plan_fft_forward(channels);
        let scratch = vec![C32::default(); fft.get_inplace_scratch_len()];
        Split { channels, taps, turn, fft, scratch, tail: Vec::new(), folded: Vec::new() }
    }

    fn process(&mut self, dc: &mut DcRemove, iq: &[C32], out: &mut [Vec<f32>]) {
        let fresh = self.tail.len();
        self.tail.extend_from_slice(iq);
        dc.apply(&mut self.tail[fresh..]);
        let (m, len) = (self.channels, self.taps.len());
        if self.tail.len() < len {
            return;
        }
        let hops = (self.tail.len() - len) / HOP + 1;
        self.folded.clear();
        self.folded.resize(hops * m, C32::default());
        for (h, f) in self.folded.chunks_exact_mut(m).enumerate() {
            let x = &self.tail[h * HOP..h * HOP + len];
            for (xs, ws) in x.chunks_exact(m).zip(self.taps.chunks_exact(m)) {
                for ((a, x), w) in f.iter_mut().zip(xs).zip(ws) {
                    *a += x * w;
                }
            }
            for (a, t) in f.iter_mut().zip(&self.turn) {
                *a *= t;
            }
        }
        self.fft.process_with_scratch(&mut self.folded, &mut self.scratch);
        for (k, o) in out.iter_mut().enumerate() {
            o.extend(self.folded[k..].iter().step_by(m).map(|z| z.norm_sqr()));
        }
        self.tail.drain(..hops * HOP);
    }
}

/// Finds messages in one channel's power.
struct Scan {
    /// Power samples per chip, rounded.
    chip: usize,
    /// Where each bit starts, in power samples from the first.
    at: Vec<usize>,
    /// Power samples a whole message needs.
    need: usize,
    sums: Vec<f64>,
    bits: Vec<u64>,
}

struct Hit {
    at: usize,
    read: Read,
    snr_db: f32,
    clear: f32,
}

impl Scan {
    fn new(rate: u32) -> Self {
        let chip = rate as f64 / HOP as f64 / CHIP_HZ;
        let at: Vec<usize> = (0..PLUS_BITS).map(|k| (k as f64 * 2.0 * chip).round() as usize).collect();
        let chip = chip.round() as usize;
        Scan { chip, need: at[PLUS_BITS - 1] + 2 * chip, at, sums: Vec::new(), bits: Vec::new() }
    }

    fn bit(&self, i: usize) -> bool {
        self.bits[i / 64] >> (i % 64) & 1 == 1
    }

    /// Messages that start in `p[..p.len() - need]`.
    fn run(&mut self, p: &[f32], hits: &mut Vec<Hit>) {
        if p.len() <= self.need {
            return;
        }
        self.sums.clear();
        self.sums.reserve(p.len() + 1);
        let mut s = 0.0f64;
        self.sums.push(0.0);
        for v in p {
            s += *v as f64;
            self.sums.push(s);
        }
        // one bit per offset: whether a Manchester bit starting there is a 1, high then low
        let c = self.chip;
        let n = p.len() + 1 - 2 * c;
        self.bits.clear();
        self.bits.resize(n / 64 + 2, 0);
        let (a, b, d) = (&self.sums[..n], &self.sums[c..c + n], &self.sums[2 * c..2 * c + n]);
        for (w, ((a, b), d)) in self.bits.iter_mut().zip(a.chunks(64).zip(b.chunks(64)).zip(d.chunks(64))) {
            for (i, ((a, b), d)) in a.iter().zip(b).zip(d).enumerate() {
                *w |= ((2.0 * b - a - d > 0.0) as u64) << i;
            }
        }
        // then 64 offsets are compared with a preamble at a time
        let starts = p.len() - self.need;
        for (sync, bits) in [(SCM_SYNC, SCM_BITS), (PLUS_SYNC, PLUS_BITS)] {
            for base in (0..starts).step_by(64) {
                let mut left = u64::MAX;
                for k in 0..sync.1 {
                    let o = base + self.at[k];
                    let (i, sh) = (o / 64, o % 64);
                    let got = if sh == 0 { self.bits[i] } else { self.bits[i] >> sh | self.bits[i + 1] << (64 - sh) };
                    left &= if sync.0 >> (sync.1 - 1 - k) & 1 == 1 { got } else { !got };
                    if left == 0 {
                        break;
                    }
                }
                while left != 0 {
                    let i = base + left.trailing_zeros() as usize;
                    left &= left - 1;
                    if i < starts {
                        hits.extend(self.read(i, bits));
                    }
                }
            }
        }
    }

    fn read(&self, i: usize, bits: usize) -> Option<Hit> {
        let mut w = [0u8; 16];
        for k in 0..bits {
            w[k / 8] |= (self.bit(i + self.at[k]) as u8) << (7 - k % 8);
        }
        let read = if bits == PLUS_BITS { parse_plus(&w) } else { parse_scm(&w) }?;
        let (snr_db, clear) = self.stand(i, bits);
        Some(Hit { at: i, read, snr_db, clear })
    }

    /// Power of the pulses over the silence between them in the message at `i`: in dB, and as a share 0–1.
    fn stand(&self, i: usize, bits: usize) -> (f32, f32) {
        let (mut on, mut off) = (0.0f64, 0.0f64);
        for k in 0..bits {
            let o = i + self.at[k];
            let first = self.sums[o + self.chip] - self.sums[o];
            let second = self.sums[o + 2 * self.chip] - self.sums[o + self.chip];
            let one = self.bit(o);
            on += if one { first } else { second };
            off += if one { second } else { first };
        }
        ((10.0 * (on / off.max(1e-30)).log10()) as f32, ((on - off) / (on + off).max(1e-30)) as f32)
    }
}

pub struct Meters {
    rate: u32,
    dc: DcRemove,
    split: Split,
    scan: Scan,
    power: Vec<Vec<f32>>,
    /// Power samples dropped so far from the front of `power`: the decoder's clock.
    gone: u64,
    /// When each meter was last heard, on that clock.
    last: HashMap<(bool, u32), f64>,
    messages: VecDeque<(Instant, Message)>,
    heard: u64,
    hits: Vec<Hit>,
}

impl Meters {
    pub fn new(rate: u32) -> Self {
        Self::with(rate, CHANNELS, OVERLAP)
    }

    pub fn with(rate: u32, channels: usize, overlap: usize) -> Self {
        Meters {
            rate,
            dc: DcRemove::default(),
            split: Split::new(channels, overlap),
            scan: Scan::new(rate),
            power: vec![Vec::new(); channels],
            gone: 0,
            last: HashMap::new(),
            messages: VecDeque::new(),
            heard: 0,
            hits: Vec::new(),
        }
    }

    /// Feed a block of the capture; every message that ends in it or before is read. `each` sees them as decoded.
    pub fn process(&mut self, iq: &[C32], mut each: impl FnMut(&Read, f64, f32, f32)) {
        self.split.process(&mut self.dc, iq, &mut self.power);
        if self.power[0].len() < CHUNK + self.scan.need {
            return;
        }
        let per_sec = self.rate as f64 / HOP as f64;
        for p in &self.power {
            self.scan.run(p, &mut self.hits);
        }
        // one message is found at several offsets and in neighbouring channels: the clearest first, the rest are repeats
        self.hits.sort_by(|a, b| b.snr_db.total_cmp(&a.snr_db));
        let mut kept: Vec<Hit> = Vec::new();
        for h in self.hits.drain(..) {
            if h.clear >= MIN_CLEAR && !kept.iter().any(|k| k.read.number == h.read.number && k.read.plus == h.read.plus && (k.at as f64 - h.at as f64).abs() < SAME_SECS * per_sec) {
                kept.push(h);
            }
        }
        kept.sort_by_key(|h| h.at);
        for h in kept {
            let t = (self.gone + h.at as u64) as f64 / per_sec;
            let before = self.last.insert((h.read.plus, h.read.number), t);
            if before.is_some_and(|b| t - b < SAME_SECS) {
                continue;
            }
            each(&h.read, t, h.snr_db, h.clear);
            self.heard += 1;
            let m = Message { id: self.heard, at_ms: crate::airlog::now_ms(), number: h.read.number, kind: h.read.kind, reading: h.read.reading, snr_db: h.snr_db };
            self.messages.push_back((Instant::now(), m));
            if self.messages.len() > KEEP {
                self.messages.pop_front();
            }
        }
        let done = self.power[0].len() - self.scan.need;
        for p in &mut self.power {
            p.drain(..done);
        }
        self.gone += done as u64;
    }

    pub fn info(&self) -> Info {
        let now = Instant::now();
        Info { messages: self.messages.iter().filter(|(t, _)| now - *t < SEND_FOR).map(|(_, m)| m.clone()).collect(), heard: self.heard }
    }
}

/// A meter for the simulator and tests: one message as on-off chips at `CHIP_HZ`, then silence to fill `secs`.
pub fn simulate(read: Read, secs: f64) -> Vec<bool> {
    let ty = match read.kind {
        Kind::Gas => 12,
        Kind::Water => 13,
        Kind::Electric => 4,
        Kind::Unknown => 6,
    };
    let (n, v) = (read.number.to_be_bytes(), read.reading.to_be_bytes());
    let mut w = Vec::new();
    if read.plus {
        w.extend([0x16, 0xA3, 0x1E, ty]);
        w.extend(n);
        w.extend(v);
        w.extend([0, 0]);
        w.extend(crc16(&w[2..14], 0x1021, 0x0971).to_be_bytes());
    } else {
        w.extend([0xF9, 0x53, n[0] << 1 & 6, ty << 2, v[1], v[2], v[3], n[1], n[2], n[3]]);
        w.extend(crc16(&w[2..10], 0x6F63, 0).to_be_bytes());
    }
    let mut chips: Vec<bool> = w.iter().flat_map(|b| (0..8).rev().flat_map(move |i| [b >> i & 1 == 1, b >> i & 1 == 0])).collect();
    chips.resize(chips.len().max((secs * CHIP_HZ) as usize), false);
    chips
}

/// `simulate` as a signal for `SimSource`.
pub fn sim_signal(hz: f64, amp: f32, read: Read, secs: f64) -> crate::device::SimSignal {
    crate::device::SimSignal { hz, amp, fm_dev: 0.0, am_depth: 1.0, tone_hz: CHIP_HZ, symbols: Some(simulate(read, secs).into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::{IqSource, SimSignal, SimSource};

    const RATE: u32 = 2_400_000;
    const GAS: Read = Read { number: 55_501_234, kind: Kind::Gas, reading: 4_812, plus: true };
    const POWER: Read = Read { number: 55_502_246, kind: Kind::Electric, reading: 38_104, plus: false };

    fn hear(signals: Vec<SimSignal>, secs: f64) -> (Vec<(Read, f64)>, Meters) {
        let mut src = SimSource::new(RATE, signals, false);
        src.set_center(CENTER_HZ as u32).unwrap();
        let (mut m, mut out, mut iq) = (Meters::new(RATE), Vec::new(), Vec::new());
        let mut raw = vec![0u8; 131_072];
        for _ in 0..(secs * RATE as f64 / 65_536.0) as usize {
            src.read(&mut raw).unwrap();
            crate::dsp::u8_to_iq(&raw, &mut iq);
            m.process(&iq, |r, t, _, _| out.push((*r, t)));
        }
        (out, m)
    }

    #[test]
    fn reads_both_formats_once_each_time_they_are_sent() {
        let (got, m) = hear(vec![sim_signal(CENTER_HZ - 730_000.0, 0.1, GAS, 0.5), sim_signal(CENTER_HZ + 415_000.0, 0.1, POWER, 0.5)], 2.0);
        for want in [GAS, POWER] {
            let at: Vec<f64> = got.iter().filter(|(r, _)| *r == want).map(|(_, t)| *t).collect();
            assert!((3..=4).contains(&at.len()), "{want:?}: {at:?}");
            assert!(at.windows(2).all(|w| (w[1] - w[0] - 0.5).abs() < 0.001), "{at:?}");
        }
        let info = m.info();
        assert_eq!(info.heard as usize, got.len());
        assert_eq!(info.messages.len(), got.len());
        assert!(info.messages.iter().all(|m| m.snr_db > 3.0), "{:?}", info.messages);
    }

    #[test]
    fn reads_a_meter_wherever_it_hops_in_the_capture() {
        for k in -10..=10 {
            let hz = CENTER_HZ + k as f64 * 110_000.0;
            let (got, _) = hear(vec![sim_signal(hz, 0.05, GAS, 0.3)], 0.6);
            assert!(got.iter().any(|(r, _)| *r == GAS), "nothing at {:+.0} kHz", (hz - CENTER_HZ) / 1e3);
        }
    }

    #[test]
    fn noise_and_steady_signals_are_not_meters() {
        let tone = SimSignal { hz: CENTER_HZ + 200_000.0, amp: 0.3, fm_dev: 3_000.0, am_depth: 0.0, tone_hz: 600.0, symbols: None };
        assert_eq!(hear(vec![tone], 10.0).0, vec![]);
    }

    /// A passing checksum on pure noise is dropped by `MIN_CLEAR`: noise never stands that clear.
    #[test]
    fn noise_stays_below_the_clear_line() {
        let mut src = SimSource::new(RATE, vec![], false);
        let mut raw = vec![0u8; 4 * RATE as usize];
        src.read(&mut raw).unwrap();
        let mut iq = Vec::new();
        crate::dsp::u8_to_iq(&raw, &mut iq);
        let mut power = vec![Vec::new(); CHANNELS];
        Split::new(CHANNELS, OVERLAP).process(&mut DcRemove::default(), &iq, &mut power);
        let mut scan = Scan::new(RATE);
        let mut most = 0.0f32;
        for p in &power {
            scan.run(p, &mut Vec::new());
            for i in (0..p.len() - scan.need).step_by(7) {
                most = most.max(scan.stand(i, SCM_BITS).1);
            }
        }
        println!("clearest noise {most}");
        assert!(most < MIN_CLEAR, "{most}");
    }

    #[test]
    fn a_damaged_message_is_dropped() {
        let mut w = [0u8; 16];
        for (i, c) in simulate(GAS, 0.0).chunks(2).enumerate() {
            w[i / 8] |= (c[0] as u8) << (7 - i % 8);
        }
        assert_eq!(parse_plus(&w), Some(GAS));
        w[10] ^= 4;
        assert_eq!(parse_plus(&w), None);
        assert_eq!(parse_scm(&[0; 16]), None);
    }
}
