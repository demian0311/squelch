//! The APRS channel: cut it out of the capture, FM-demodulate it, and recover AX.25 frames from the 1200 baud tones.
//!
//! Bell 202: a level is a tone, 1200 or 2200 Hz, on narrow FM. The bits are NRZI in HDLC frames, as AIS sends them
//! (`ais::phy`). Each tone is measured over one bit. Some radios send the high tone louder than the low one and some
//! softer, so the two are compared at several weights, each with its own bit clock and framer; a frame found by
//! several is kept once.

use crate::ais::phy::Hdlc;
use crate::dsp::{fast_atan2, lowpass, DcBlock, Decimate, Decimator, Mixer, C32};

pub const BAUD: f32 = 1_200.0;
pub const LOW_HZ: f32 = 1_200.0;
pub const HIGH_HZ: f32 = 2_200.0;
const IF_RATE: u32 = 48_000;
const AUDIO_RATE: u32 = 24_000;
const SPS: usize = (AUDIO_RATE as f32 / BAUD) as usize;
/// Narrow FM is up to 16 kHz wide, plus a frequency error.
const PASS_HZ: f32 = 8_500.0;
const STOP_HZ: f32 = 14_000.0;
/// Both tones repeat within this many audio samples (24000 / 200).
const TABLE: usize = 120;
/// The high tone's weight against the low one.
const WEIGHTS: [f32; 6] = [0.5, 0.71, 1.0, 1.41, 2.0, 2.83];
/// How far a bit clock moves toward each crossing.
const TIMING_GAIN: f32 = 0.1;
/// The power follows the signal this quickly (IF samples).
const POWER_SAMPLES: f32 = 480.0;
/// Longest frame kept: the largest AX.25 frame, 330 bytes, with its stuffing.
const MAX_BITS: usize = 3_300;
/// The same frame at two weights is found within a few bits.
const SAME_FRAME_SAMPLES: u64 = AUDIO_RATE as u64 / 10;

/// One frame that passed its CRC, without the CRC, and its power in dB full scale.
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub bytes: Vec<u8>,
    pub power_db: f32,
}

struct Slicer {
    weight: f32,
    phase: f32,
    prev: f32,
    framer: Hdlc,
}

pub struct Channel {
    mixer: Mixer,
    filter: Decimate<C32>,
    last: C32,
    dc: DcBlock,
    audio: Decimator<f32>,
    low: [C32; TABLE],
    high: [C32; TABLE],
    window: [(C32, C32); SPS],
    slicers: Vec<Slicer>,
    power: f32,
    /// Audio samples processed, the clock of `recent`.
    t: u64,
    recent: Vec<(u64, Vec<u8>)>,
    ifb: Vec<C32>,
    fm: Vec<f32>,
    aud: Vec<f32>,
}

fn table(hz: f32) -> [C32; TABLE] {
    std::array::from_fn(|i| {
        let p = -std::f32::consts::TAU * hz * i as f32 / AUDIO_RATE as f32;
        C32::new(p.cos(), p.sin())
    })
}

impl Channel {
    /// `offset_hz` is the channel relative to the capture centre; `in_rate` a multiple of 48 kHz.
    pub fn new(offset_hz: f64, in_rate: u32) -> Self {
        let zero = C32::new(0.0, 0.0);
        Channel {
            mixer: Mixer::new(offset_hz, in_rate as f64),
            filter: Decimate::new(in_rate as f32, PASS_HZ, STOP_HZ, (in_rate / IF_RATE) as usize),
            last: C32::new(1.0, 0.0),
            dc: DcBlock::new(),
            audio: Decimator::new(lowpass(3_500.0 / IF_RATE as f32, 3_000.0 / IF_RATE as f32), (IF_RATE / AUDIO_RATE) as usize),
            low: table(LOW_HZ),
            high: table(HIGH_HZ),
            window: [(zero, zero); SPS],
            slicers: WEIGHTS.iter().map(|&weight| Slicer { weight, phase: 0.0, prev: 0.0, framer: Hdlc::new(MAX_BITS) }).collect(),
            power: 0.0,
            t: 0,
            recent: Vec::new(),
            ifb: Vec::new(),
            fm: Vec::new(),
            aud: Vec::new(),
        }
    }

    /// Feed capture samples; frames that passed their CRC are appended to `out`.
    pub fn process(&mut self, iq: &[C32], out: &mut Vec<Frame>) {
        self.ifb.clear();
        self.filter.process_mixed(iq, &mut self.mixer, &mut self.ifb);
        self.fm.clear();
        for &s in &self.ifb {
            self.power += (s.norm_sqr() - self.power) / POWER_SAMPLES;
            let d = s * self.last.conj();
            self.last = s;
            self.fm.push(fast_atan2(d.im, d.re));
        }
        // a frequency error is the audio's DC
        self.dc.process(&mut self.fm);
        self.aud.clear();
        self.audio.process(&self.fm, &mut self.aud);
        let power_db = 10.0 * self.power.max(1e-12).log10();
        for i in 0..self.aud.len() {
            self.audio_in(self.aud[i], power_db, out);
        }
    }

    /// One audio sample at `AUDIO_RATE`.
    fn audio_in(&mut self, a: f32, power_db: f32, out: &mut Vec<Frame>) {
        let at = (self.t % TABLE as u64) as usize;
        self.window[(self.t % SPS as u64) as usize] = (self.low[at] * a, self.high[at] * a);
        self.t += 1;
        let zero = C32::new(0.0, 0.0);
        let (l, h) = self.window.iter().fold((zero, zero), |(l, h), w| (l + w.0, h + w.1));
        let (l, h) = (l.norm_sqr().sqrt(), h.norm_sqr().sqrt());
        let step = 1.0 / SPS as f32;
        for s in &mut self.slicers {
            let y = l - s.weight * h;
            let before = s.phase;
            s.phase += step;
            if (s.prev < 0.0) != (y < 0.0) {
                // a level changes between bits: that moment is phase 0
                let mut off = before + s.prev / (s.prev - y) * step;
                off -= off.round();
                s.phase -= TIMING_GAIN * off;
            }
            s.prev = y;
            if before < 0.5 && s.phase >= 0.5 {
                if let Some(bytes) = s.framer.push(y > 0.0) {
                    let t = self.t;
                    self.recent.retain(|(at, _)| t - at < SAME_FRAME_SAMPLES);
                    if !self.recent.iter().any(|(_, r)| *r == bytes) {
                        self.recent.push((t, bytes.clone()));
                        out.push(Frame { bytes, power_db });
                    }
                }
            }
            if s.phase >= 1.0 {
                s.phase -= 1.0;
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::ais::phy::{nrzi, on_air, tests::noise};

    /// A narrow FM transmitter `offset_hz` from the capture centre sending `levels`, the high tone `twist` times as
    /// loud as the low one.
    pub fn afsk(iq: &mut [C32], rate: f64, offset_hz: f64, start: usize, levels: &[bool], amp: f32, twist: f64) {
        let tau = std::f64::consts::TAU;
        let (mut tone, mut phase) = (0.0f64, 0.7f64);
        let n = (levels.len() as f64 * rate / BAUD as f64) as usize;
        for i in 0..n {
            let low = levels[((i as f64 / rate * BAUD as f64) as usize).min(levels.len() - 1)];
            tone += tau * if low { LOW_HZ } else { HIGH_HZ } as f64 / rate;
            let dev = 3_000.0 * if low { 1.0 } else { twist } / twist.max(1.0);
            phase += tau * (offset_hz + dev * tone.sin()) / rate;
            let Some(o) = iq.get_mut(start + i) else { break };
            *o += C32::new(phase.cos() as f32, phase.sin() as f32) * amp;
        }
    }

    /// Levels for `msg` after `flags` opening flags.
    pub fn levels(msg: &[u8], flags: usize) -> Vec<bool> {
        let mut bits: Vec<bool> = (0..flags * 8).map(|i| 0x7Eu8 >> (i % 8) & 1 == 1).collect();
        bits.extend(on_air(msg).into_iter().skip(24));
        let mut level = false;
        nrzi(&bits, &mut level)
    }

    #[test]
    fn decodes_tones_off_frequency_and_uneven() {
        let rate = 2_400_000.0;
        let msg = crate::aprs::msg::frame("N0CALL-9", "APRS", &["WIDE1-1"], b"!3944.35N/10459.42W>088/036 test");
        for (start, off, twist) in [(1_000, 0.0, 1.0), (1_777, 1_500.0, 1.8), (2_100, -1_200.0, 0.5)] {
            let lv = levels(&msg, 30);
            let mut iq = noise(start + (lv.len() + 20) * 2_000, 0.03, start as u32);
            afsk(&mut iq, rate, 200_000.0 + off, start, &lv, 0.02, twist);
            let mut ch = Channel::new(200_000.0, rate as u32);
            let mut out = Vec::new();
            for c in iq.chunks(65_536) {
                ch.process(c, &mut out);
            }
            assert_eq!(out.len(), 1, "off {off} twist {twist}");
            assert_eq!(out[0].bytes, msg);
            assert!((out[0].power_db - 20.0 * 0.02f32.log10()).abs() < 2.0, "{}", out[0].power_db);
        }
    }

    #[test]
    fn noise_has_no_frames() {
        let mut ch = Channel::new(0.0, 2_400_000);
        let mut out = Vec::new();
        for s in 0..20 {
            ch.process(&noise(240_000, 0.1, s), &mut out);
        }
        assert!(out.is_empty(), "{out:?}");
    }
}
