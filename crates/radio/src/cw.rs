//! CW (Morse): the tuned sideband audio, before the squelch, read by ggmorse (vendored C++, `ggmorse/`, built by
//! `build.rs`). ggmorse finds the tone (200–1200 Hz) and the speed itself. Runs on the radio thread: at 4 kHz it
//! costs little (`bench`).

use serde::Serialize;

use crate::demod::AUDIO_RATE;
use crate::dsp::Decimate;

/// ggmorse's input rate.
pub const RATE: u32 = 4_000;
/// Characters kept in `Info::text`.
pub const KEEP_CHARS: usize = 600;
/// The tone gate's frame: 20 ms at `RATE`, so a 50 Hz wide look at the pitch.
const FRAME: usize = 80;
/// How much of a frame's energy must sit on the pitch for the frame to count as key-down. A steady tone gives 1,
/// white noise `2 / FRAME` on average (0.025) and above 0.3 about once in e^12 frames.
const KEYED_SHARE: f32 = 0.3;
/// Frames looked back over (2 s) and the share of them that must be key-down: Morse is keyed about half the time.
const GATE_FRAMES: usize = 100;
const GATE_KEYED: f32 = 0.1;

mod ffi {
    use std::os::raw::{c_char, c_float, c_int, c_void};
    extern "C" {
        pub fn sq_morse_new() -> *mut c_void;
        pub fn sq_morse_free(h: *mut c_void);
        pub fn sq_morse_push(h: *mut c_void, s: *const c_float, n: c_int, out: *mut c_char, max: c_int) -> c_int;
        pub fn sq_morse_stats(h: *const c_void, pitch_hz: *mut c_float, wpm: *mut c_float);
    }
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Info {
    /// The last `KEEP_CHARS` characters read on this frequency.
    pub text: String,
    /// Characters read since the frequency was tuned; the page appends only what is new.
    pub count: u64,
    /// The tone ggmorse locked on, Hz of audio; 0 before it has one.
    pub pitch_hz: f32,
    /// The sender's speed, words per minute; 0 before it has one.
    pub wpm: f32,
    /// A tone is keyed at the pitch now: without one, pitch and speed are ggmorse's guesses on noise.
    pub tone: bool,
}

/// ggmorse reads letters into noise too, so a character only counts while a real tone stands at the pitch it found:
/// before 2026-11-28 an empty frequency in the simulator read "EI ??E EBEH??".
pub struct Cw {
    handle: *mut std::os::raw::c_void,
    down: Decimate<f32>,
    buf: Vec<f32>,
    info: Info,
    /// samples not yet a whole gate frame
    frame: Vec<f32>,
    /// the last `GATE_FRAMES` frames: key-down or not
    keyed: std::collections::VecDeque<bool>,
}

/// The share of a frame's energy at `hz`: Goertzel power scaled so a pure tone gives 1.
fn tone_share(x: &[f32], hz: f32) -> f32 {
    let w = std::f32::consts::TAU * hz / RATE as f32;
    let c = 2.0 * w.cos();
    let (mut s1, mut s2) = (0.0f32, 0.0f32);
    let mut energy = 0.0f32;
    for &v in x {
        let s0 = v + c * s1 - s2;
        s2 = s1;
        s1 = s0;
        energy += v * v;
    }
    let power = s1 * s1 + s2 * s2 - c * s1 * s2;
    if energy <= 0.0 {
        return 0.0;
    }
    2.0 * power / (x.len() as f32 * energy)
}

// SAFETY: the handle is owned and used from one thread at a time
unsafe impl Send for Cw {}

impl Cw {
    pub fn new() -> Self {
        Cw {
            // SAFETY: a fresh heap handle, freed in Drop
            handle: unsafe { ffi::sq_morse_new() },
            // the tone sits under 1200 Hz; nothing above the new Nyquist may fold onto it
            down: Decimate::new(AUDIO_RATE as f32, 1_400.0, 1_900.0, (AUDIO_RATE / RATE) as usize),
            buf: Vec::new(),
            info: Info::default(),
            frame: Vec::with_capacity(FRAME),
            keyed: std::collections::VecDeque::with_capacity(GATE_FRAMES),
        }
    }

    /// Whether a tone has been keyed at the pitch lately.
    fn tone_present(&self) -> bool {
        self.keyed.len() >= GATE_FRAMES / 2 && self.keyed.iter().filter(|&&k| k).count() as f32 >= GATE_KEYED * self.keyed.len() as f32
    }

    /// Sideband audio at `AUDIO_RATE`, unsquelched.
    pub fn push(&mut self, pcm: &[f32]) {
        self.buf.clear();
        self.down.process(pcm, &mut self.buf);
        // the gate looks at the pitch ggmorse settled on before this block
        let pitch = self.info.pitch_hz;
        for &v in &self.buf {
            self.frame.push(v);
            if self.frame.len() == FRAME {
                let k = pitch > 0.0 && tone_share(&self.frame, pitch) > KEYED_SHARE;
                if self.keyed.len() == GATE_FRAMES {
                    self.keyed.pop_front();
                }
                self.keyed.push_back(k);
                self.frame.clear();
            }
        }
        let open = self.tone_present();
        self.info.tone = open;
        let mut out = [0 as std::os::raw::c_char; 256];
        // SAFETY: `buf` holds `len` samples; `out` has room for the `max` the shim may write
        let n = unsafe { ffi::sq_morse_push(self.handle, self.buf.as_ptr(), self.buf.len() as i32, out.as_mut_ptr(), out.len() as i32) };
        for &c in &out[..n.max(0) as usize] {
            let c = c as u8 as char;
            // '?' is ggmorse's "no such letter"
            if open && c != '?' && (c.is_ascii_graphic() || c == ' ') {
                // one space between words is enough
                if !(c == ' ' && self.info.text.ends_with(' ')) {
                    self.info.text.push(c);
                    self.info.count += 1;
                }
            }
        }
        if self.info.text.len() > KEEP_CHARS {
            let cut = self.info.text.len() - KEEP_CHARS;
            self.info.text.drain(..cut);
        }
        let (mut p, mut w) = (0.0, 0.0);
        // SAFETY: the handle is live; two plain out-parameters
        unsafe { ffi::sq_morse_stats(self.handle, &mut p, &mut w) };
        self.info.pitch_hz = if p.is_finite() && p > 0.0 { p } else { 0.0 };
        self.info.wpm = if w.is_finite() && w > 0.0 { w } else { 0.0 };
    }

    /// A new frequency: what was read on the old one goes.
    pub fn clear(&mut self) {
        let (pitch_hz, wpm) = (self.info.pitch_hz, self.info.wpm);
        self.info = Info { pitch_hz, wpm, ..Info::default() };
        self.keyed.clear();
    }

    pub fn info(&self) -> Info {
        self.info.clone()
    }
}

impl Default for Cw {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for Cw {
    fn drop(&mut self) {
        // SAFETY: made by sq_morse_new, freed once
        unsafe { ffi::sq_morse_free(self.handle) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MORSE: &[(char, &str)] = &[
        ('A', ".-"), ('B', "-..."), ('C', "-.-."), ('D', "-.."), ('E', "."), ('F', "..-."), ('G', "--."), ('H', "...."),
        ('I', ".."), ('J', ".---"), ('K', "-.-"), ('L', ".-.."), ('M', "--"), ('N', "-."), ('O', "---"), ('P', ".--."),
        ('Q', "--.-"), ('R', ".-."), ('S', "..."), ('T', "-"), ('U', "..-"), ('V', "...-"), ('W', ".--"), ('X', "-..-"),
        ('Y', "-.--"), ('Z', "--.."), ('0', "-----"), ('1', ".----"), ('2', "..---"), ('3', "...--"), ('4', "....-"),
        ('5', "....."), ('6', "-...."), ('7', "--..."), ('8', "---.."), ('9', "----."), ('/', "-..-."),
    ];

    /// `text` keyed as a `tone` Hz sine at `wpm` (PARIS timing: a dot is 1.2 / wpm s), with white noise under it.
    fn keyed(text: &str, wpm: f32, tone: f32, noise: f32) -> Vec<f32> {
        let rate = AUDIO_RATE as f32;
        let dot = (1.2 / wpm * rate) as usize;
        let mut on = Vec::new();
        for (i, c) in text.chars().enumerate() {
            if c == ' ' {
                on.extend(std::iter::repeat_n(false, 4 * dot));
                continue;
            }
            if i > 0 {
                on.extend(std::iter::repeat_n(false, 3 * dot));
            }
            let code = MORSE.iter().find(|(k, _)| *k == c).unwrap().1;
            for (j, s) in code.chars().enumerate() {
                if j > 0 {
                    on.extend(std::iter::repeat_n(false, dot));
                }
                on.extend(std::iter::repeat_n(true, if s == '.' { dot } else { 3 * dot }));
            }
        }
        on.extend(std::iter::repeat_n(false, 20 * dot));
        let mut seed = 12345u32;
        on.iter()
            .enumerate()
            .map(|(i, &k)| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let n = (seed >> 8) as f32 / (1u32 << 24) as f32 - 0.5;
                let t = i as f32 / rate;
                (if k { 0.5 * (std::f32::consts::TAU * tone * t).sin() } else { 0.0 }) + noise * n
            })
            .collect()
    }

    #[test]
    fn reads_keyed_morse() {
        let text = "CQ CQ CQ DE W1AW W1AW K   CQ CQ CQ DE W1AW W1AW K";
        let audio = keyed(text, 20.0, 700.0, 0.2);
        let mut cw = Cw::new();
        // engine-sized blocks
        for block in audio.chunks(4_800) {
            cw.push(block);
        }
        let i = cw.info();
        assert!(i.text.contains("W1AW"), "{:?}", i.text);
        assert!((i.pitch_hz - 700.0).abs() < 50.0, "{}", i.pitch_hz);
        assert!((i.wpm - 20.0).abs() < 4.0, "{}", i.wpm);
    }

    #[test]
    fn noise_reads_nothing() {
        let audio = keyed("", 20.0, 700.0, 0.5);
        let mut cw = Cw::new();
        for _ in 0..10 {
            for block in audio.chunks(4_800) {
                cw.push(block);
            }
        }
        assert_eq!(cw.info().text, "");
    }

    #[test]
    fn the_gate_tells_a_tone_from_noise() {
        let tone: Vec<f32> = (0..FRAME).map(|i| (std::f32::consts::TAU * 700.0 * i as f32 / RATE as f32).sin()).collect();
        assert!(tone_share(&tone, 700.0) > 0.9);
        assert!(tone_share(&tone, 1_000.0) < 0.1);
    }
}
