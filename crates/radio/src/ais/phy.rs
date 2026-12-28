//! One AIS channel: cut it out of the capture, FM-demodulate it, and recover HDLC frames from the 9600 baud GMSK.
//!
//! GMSK at 9600 baud with ±2400 Hz deviation; the bits are NRZI (a 0 changes the level, a 1 keeps it) and HDLC
//! framed: 0x7E flags, a 0 stuffed after five 1s, bytes least significant bit first, a CRC-16/X-25 at the end.
//! The channel is brought to 48 kHz, five samples a bit. A packet is short (about 26 ms) and starts with only a
//! 24-bit training sequence, so rather than lock a clock, each of the five sample phases has its own framer; a
//! frame found by several is kept once.

use crate::dsp::{fast_atan2, Decimate, Mixer, C32};

pub const BAUD: f32 = 9_600.0;
const IF_RATE: u32 = 48_000;
const SPS: usize = (IF_RATE as f32 / BAUD) as usize;
/// The signal is ±2.4 kHz plus its GMSK skirts; the other AIS channel is 50 kHz away. Wide enough for a ship's
/// and the dongle's frequency errors together.
const PASS_HZ: f32 = 8_000.0;
const STOP_HZ: f32 = 14_000.0;
/// The frequency error is the midpoint between the two levels; each follows its own side this quickly (samples),
/// to settle inside the 24-bit training sequence.
const LEVEL_SAMPLES: f32 = 40.0;
const DRIFT_SAMPLES: f32 = 160.0;
/// Where the levels start when a packet starts, either side of the offset: about where a GMSK bit reaches.
const START_HZ: f32 = 1_800.0;
/// The offset packets share (mostly the dongle's own error), learnt over many packets.
const OFFSET_SAMPLES: f32 = 5_000.0;
/// A packet's power is this many times the noise floor; the floor falls and rises this quickly (samples).
const ON_RATIO: f32 = 3.0;
const FLOOR_FALL_SAMPLES: f32 = 500.0;
const FLOOR_RISE_SAMPLES: f32 = 48_000.0;
/// The power follows the signal this quickly (samples), so it reads the packet and not the quiet after it.
const POWER_SAMPLES: f32 = 40.0;
/// Longest frame kept: a five-slot message with its stuffing.
const MAX_BITS: usize = 1_400;
/// The same frame from two phases is found within a few bits.
const SAME_FRAME_SAMPLES: u64 = IF_RATE as u64 / 20;

/// One frame that passed its CRC: the message bytes, without the CRC, and its power in dB full scale.
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub bytes: Vec<u8>,
    pub power_db: f32,
}

/// HDLC framing out of NRZI levels. APRS uses it too (`aprs::phy`).
pub(crate) struct Hdlc {
    max_bits: usize,
    level: bool,
    ones: u32,
    bits: Vec<bool>,
    open: bool,
}

impl Hdlc {
    pub(crate) fn new(max_bits: usize) -> Self {
        Hdlc { max_bits, level: false, ones: 0, bits: Vec::new(), open: false }
    }

    /// One NRZI level; a frame that ends here and passes its CRC is returned.
    pub(crate) fn push(&mut self, level: bool) -> Option<Vec<u8>> {
        let bit = level == self.level;
        self.level = level;
        if bit {
            self.ones += 1;
            if self.ones > 6 {
                self.open = false;
                self.bits.clear();
            } else if self.open {
                self.bits.push(true);
            }
            return None;
        }
        let ones = std::mem::replace(&mut self.ones, 0);
        if ones == 5 {
            // stuffed
            return None;
        }
        if ones == 6 {
            // a flag: what came before it, less its own 0 and six 1s, is a frame
            let n = self.bits.len().saturating_sub(7);
            let frame = if self.open && n >= 64 && n % 8 == 0 { Some(bytes_of(&self.bits[..n])) } else { None };
            self.bits.clear();
            self.open = true;
            return frame.filter(|b| crc16(b) == GOOD_CRC).map(|mut b| {
                b.truncate(b.len() - 2);
                b
            });
        }
        if self.open {
            self.bits.push(false);
            if self.bits.len() > self.max_bits {
                self.open = false;
                self.bits.clear();
            }
        }
        None
    }
}

/// Bytes sent least significant bit first.
fn bytes_of(bits: &[bool]) -> Vec<u8> {
    bits.chunks(8).map(|c| c.iter().enumerate().fold(0u8, |v, (i, &b)| v | (b as u8) << i)).collect()
}

/// CRC-16/X-25 without its final inversion. Over a frame and its CRC it comes to `GOOD_CRC`.
pub fn crc16(bytes: &[u8]) -> u16 {
    let mut c = 0xFFFFu16;
    for &b in bytes {
        c ^= b as u16;
        for _ in 0..8 {
            c = if c & 1 == 1 { c >> 1 ^ 0x8408 } else { c >> 1 };
        }
    }
    c
}
const GOOD_CRC: u16 = 0xF0B8;

/// The bits on the air for one message, before NRZI: training sequence, flag, the stuffed message and its CRC, flag.
pub fn on_air(msg: &[u8]) -> Vec<bool> {
    let mut out: Vec<bool> = (0..24).map(|i| i % 2 == 1).collect();
    let flag = |out: &mut Vec<bool>| out.extend((0..8).map(|i| 0x7Eu8 >> i & 1 == 1));
    flag(&mut out);
    let crc = !crc16(msg);
    let mut ones = 0;
    for b in msg.iter().copied().chain(crc.to_le_bytes()) {
        for i in 0..8 {
            let bit = b >> i & 1 == 1;
            out.push(bit);
            ones = if bit { ones + 1 } else { 0 };
            if ones == 5 {
                out.push(false);
                ones = 0;
            }
        }
    }
    flag(&mut out);
    out
}

/// Bits to NRZI levels, starting from `level`: a 0 changes the level.
pub fn nrzi(bits: &[bool], level: &mut bool) -> Vec<bool> {
    bits.iter()
        .map(|&b| {
            if !b {
                *level = !*level;
            }
            *level
        })
        .collect()
}

pub struct Channel {
    hz: f64,
    mixer: Mixer,
    filter: Decimate<C32>,
    last: C32,
    window: [f32; SPS],
    pos: usize,
    sum: f32,
    dc: f32,
    hi: f32,
    lo: f32,
    offset: f32,
    floor: f32,
    on: bool,
    power: f32,
    phase: usize,
    framers: Vec<Hdlc>,
    /// IF samples processed, the clock of `recent`.
    t: u64,
    recent: Vec<(u64, Vec<u8>)>,
    ifb: Vec<C32>,
}

impl Channel {
    /// `offset_hz` is the channel relative to the capture centre; `in_rate` a multiple of 48 kHz.
    pub fn new(hz: f64, offset_hz: f64, in_rate: u32) -> Self {
        Channel {
            hz,
            mixer: Mixer::new(offset_hz, in_rate as f64),
            filter: Decimate::new(in_rate as f32, PASS_HZ, STOP_HZ, (in_rate / IF_RATE) as usize),
            last: C32::new(1.0, 0.0),
            window: [0.0; SPS],
            pos: 0,
            sum: 0.0,
            dc: 0.0,
            hi: START_HZ,
            lo: -START_HZ,
            offset: 0.0,
            // full scale: it falls to the noise in a tenth of a second
            floor: 1.0,
            on: false,
            power: 0.0,
            phase: 0,
            framers: (0..SPS).map(|_| Hdlc::new(MAX_BITS)).collect(),
            t: 0,
            recent: Vec::new(),
            ifb: Vec::new(),
        }
    }

    pub fn hz(&self) -> f64 {
        self.hz
    }

    /// Feed capture samples; frames that passed their CRC are appended to `out`.
    pub fn process(&mut self, iq: &[C32], out: &mut Vec<Frame>) {
        self.ifb.clear();
        self.filter.process_mixed(iq, &mut self.mixer, &mut self.ifb);
        let ifb = std::mem::take(&mut self.ifb);
        self.if_in(&ifb, out);
        self.ifb = ifb;
    }

    /// Demodulate samples at `IF_RATE`.
    fn if_in(&mut self, ifb: &[C32], out: &mut Vec<Frame>) {
        let k = IF_RATE as f32 / std::f32::consts::TAU;
        for &s in ifb {
            self.power += (s.norm_sqr() - self.power) / POWER_SAMPLES;
            let d = s * self.last.conj();
            self.last = s;
            let f = fast_atan2(d.im, d.re) * k;
            // a one-bit moving average is the matched filter
            self.sum += f - self.window[self.pos];
            self.window[self.pos] = f;
            self.pos = (self.pos + 1) % SPS;
            let y = self.sum / SPS as f32;
            self.phase = (self.phase + 1) % SPS;
            // the noise floor falls quickly and rises slowly, so it sits near the quiet between packets
            let rate = if self.power < self.floor { FLOOR_FALL_SAMPLES } else { FLOOR_RISE_SAMPLES };
            self.floor += (self.power - self.floor) / rate;
            let on = self.power > ON_RATIO * self.floor;
            if on && !self.on {
                // a packet starts: the levels start either side of the offset packets have had
                (self.hi, self.lo) = (self.offset + START_HZ, self.offset - START_HZ);
            }
            self.on = on;
            if on {
                // two levels, each following the samples on its side of the midpoint between them, and the other
                // level drifting toward it, so a level that started wrong comes back to the signal
                if y > self.dc {
                    self.hi += (y - self.hi) / LEVEL_SAMPLES;
                    self.lo += (y - self.lo) / DRIFT_SAMPLES;
                } else {
                    self.lo += (y - self.lo) / LEVEL_SAMPLES;
                    self.hi += (y - self.hi) / DRIFT_SAMPLES;
                }
                self.dc = (self.hi + self.lo) / 2.0;
                self.offset += (self.dc - self.offset) / OFFSET_SAMPLES;
            }
            self.t += 1;
            if let Some(bytes) = self.framers[self.phase].push(y > self.dc) {
                let t = self.t;
                self.recent.retain(|(at, _)| t - at < SAME_FRAME_SAMPLES);
                if !self.recent.iter().any(|(_, r)| *r == bytes) {
                    self.recent.push((t, bytes.clone()));
                    out.push(Frame { bytes, power_db: 10.0 * self.power.max(1e-12).log10() });
                }
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn crc_check_value() {
        assert_eq!(!crc16(b"123456789"), 0x906E);
    }

    /// erf, Abramowitz and Stegun 7.1.26: good to 1.5e-7.
    fn erf(x: f64) -> f64 {
        let t = 1.0 / (1.0 + 0.3275911 * x.abs());
        let y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * (-x * x).exp();
        y.copysign(x)
    }

    /// A GMSK transmitter (BT 0.4) on `offset_hz` from the capture centre sending `levels`, as capture samples,
    /// starting `start` samples in.
    pub fn gmsk(iq: &mut [C32], rate: f64, offset_hz: f64, start: usize, levels: &[bool], amp: f32) {
        let sps = rate / BAUD as f64;
        let bt = 0.4;
        let sigma = (2f64.ln()).sqrt() / (std::f64::consts::TAU * bt);
        let pulse = |t: f64| 0.5 * (erf((t + 0.5) / (std::f64::consts::SQRT_2 * sigma)) - erf((t - 0.5) / (std::f64::consts::SQRT_2 * sigma)));
        let n = (levels.len() as f64 * sps) as usize;
        let mut phase = 0.7f64;
        for i in 0..n {
            let t = i as f64 / sps;
            let k = t as usize;
            let mut f = 0.0;
            for j in k.saturating_sub(3)..(k + 4).min(levels.len()) {
                f += if levels[j] { 1.0 } else { -1.0 } * pulse(t - j as f64 - 0.5);
            }
            phase += std::f64::consts::TAU * (offset_hz + 2_400.0 * f) / rate;
            let Some(o) = iq.get_mut(start + i) else { break };
            *o += C32::new(phase.cos() as f32, phase.sin() as f32) * amp;
        }
    }

    pub fn noise(n: usize, sigma: f32, seed: u32) -> Vec<C32> {
        let mut seed = seed;
        let mut u = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 8) as f32 / (1u32 << 24) as f32
        };
        (0..n)
            .map(|_| {
                let (a, b) = (u().max(1e-9), u());
                let r = sigma * (-2.0 * a.ln()).sqrt();
                C32::new(r * (std::f32::consts::TAU * b).cos(), r * (std::f32::consts::TAU * b).sin())
            })
            .collect()
    }

    #[test]
    fn decodes_gmsk_off_frequency_at_any_timing() {
        let msg = crate::ais::msg::position_a(366_000_001, 0, 14.2, 20.51, -86.97, 200.5, 201);
        let rate = 2_400_000.0;
        // 0.02 is about 14 dB over the noise in the channel filter; 0.014 decodes with a perfect offset, not with ours
        const AMP: f32 = 0.02;
        for (start, off, level) in [(1_000, 0.0, false), (1_137, 900.0, true), (2_049, -1_500.0, false), (1_500, 400.0, true), (1_777, 1_200.0, true), (1_222, -1_000.0, false)] {
            // a little quiet first, for the noise floor
            let start = start + rate as usize / 5;
            let mut iq = noise(rate as usize * 3 / 10, 0.03, start as u32);
            let mut lv = level;
            gmsk(&mut iq, rate, 25_000.0 + off, start, &nrzi(&on_air(&msg), &mut lv), AMP);
            let mut ch = Channel::new(0.0, 25_000.0, 2_400_000);
            let mut out = Vec::new();
            for c in iq.chunks(65_536) {
                ch.process(c, &mut out);
            }
            assert_eq!(out.len(), 1, "start {start} off {off}");
            assert_eq!(out[0].bytes, msg);
            assert!((out[0].power_db - 20.0 * AMP.log10()).abs() < 1.5, "{}", out[0].power_db);
        }
    }

    #[test]
    fn noise_has_no_frames() {
        let mut ch = Channel::new(0.0, 0.0, 2_400_000);
        let mut out = Vec::new();
        for s in 0..20 {
            ch.process(&noise(240_000, 0.1, s), &mut out);
        }
        assert!(out.is_empty(), "{out:?}");
    }
}
