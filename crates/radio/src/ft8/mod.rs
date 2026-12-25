//! FT8 and FT4: slots of USB audio (15 s, 7.5 s), decoded by ft8_lib (vendored C, `ft8_lib/`, built by `build.rs`).
//!
//! `Dials` cuts each FT8/FT4 dial in the capture out of the I/Q, whatever is tuned (as ACARS does), and makes it
//! 48 kHz USB audio. Per dial the radio thread only decimates to 12 kHz and cuts the audio on UTC slot boundaries
//! (`Ft8::push`); a whole slot goes down a channel to that dial's thread, which decodes it and keeps `KEEP_MS`.

use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::demod::AUDIO_RATE;
use crate::dsp::{Decimate, Mixer, C32};

/// ft8_lib's input rate.
pub const RATE: u32 = 12_000;

/// The two modes ft8_lib decodes: the same messages, FT4 in half the time.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Ft8,
    Ft4,
}

impl Protocol {
    pub fn slot_ms(self) -> i64 {
        match self {
            Protocol::Ft8 => 15_000,
            Protocol::Ft4 => 7_500,
        }
    }
}
/// A slot whose audio starts later than this after its boundary misses the start of every transmission
/// (they start 0.5 s in), so it is not decoded.
const LATE_START_SECS: f64 = 0.5;
/// The sample clock and the wall clock may part by this much before the clock is set again: dropped
/// samples, a pause in pushing (another mode), a retune flush.
const DRIFT_SECS: f64 = 0.5;
/// How long `Info` keeps messages: eight FT8 slots.
pub const KEEP_MS: i64 = 120_000;
const MAX_PER_SLOT: usize = 50;
/// Slots queued for the decoder before the radio thread drops one rather than wait.
const QUEUE: usize = 2;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Message {
    pub mode: Protocol,
    /// Start of the slot, UTC ms.
    pub slot_ms: i64,
    /// Dial (the USB carrier) while the slot was heard.
    pub dial_hz: f64,
    /// Audio offset above the dial.
    pub hz: f32,
    /// Start of the transmission after the slot boundary, s (0.5 when sender and clock agree).
    pub dt: f32,
    /// ft8_lib's sync score: higher is stronger. Not a dB figure.
    pub score: f32,
    pub text: String,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Info {
    /// Messages of the last `KEEP_MS`, oldest slot first within each dial.
    pub messages: Vec<Message>,
    /// Slots decoded since decoding started.
    pub slots: u64,
    /// Start of the last slot decoded, UTC ms.
    pub last_slot_ms: Option<i64>,
}

mod ffi {
    use std::os::raw::{c_char, c_float, c_int, c_void};
    #[repr(C)]
    pub struct Decode {
        pub score: c_float,
        pub dt: c_float,
        pub hz: c_float,
        pub text: [c_char; 35],
    }
    extern "C" {
        pub fn sq_ft8_new(ft4: c_int) -> *mut c_void;
        pub fn sq_ft8_free(h: *mut c_void);
        pub fn sq_ft8_decode(h: *mut c_void, samples: *const c_float, n: c_int, out: *mut Decode, max: c_int) -> c_int;
    }
}

/// One decode of one slot, before it is given a time and a dial.
#[derive(Clone, Debug, PartialEq)]
pub struct Decode {
    pub hz: f32,
    pub dt: f32,
    pub score: f32,
    pub text: String,
}

/// ft8_lib's monitor and callsign table. Not shared between threads.
pub struct Decoder(*mut std::os::raw::c_void);

// SAFETY: the handle is owned; ft8_lib keeps no global state (the shim's hash table pointer is thread-local)
unsafe impl Send for Decoder {}

impl Decoder {
    pub fn new(mode: Protocol) -> Self {
        // SAFETY: returns a fresh heap handle, freed in Drop
        Decoder(unsafe { ffi::sq_ft8_new((mode == Protocol::Ft4) as i32) })
    }

    /// Decodes one slot of 12 kHz audio from the slot's boundary.
    pub fn decode(&mut self, samples: &[f32]) -> Vec<Decode> {
        let mut out: Vec<ffi::Decode> = Vec::with_capacity(MAX_PER_SLOT);
        // SAFETY: `out` has room for MAX_PER_SLOT; the shim writes at most that many and returns the count
        let n = unsafe {
            let n = ffi::sq_ft8_decode(self.0, samples.as_ptr(), samples.len() as i32, out.as_mut_ptr(), MAX_PER_SLOT as i32);
            out.set_len(n.max(0) as usize);
            n
        };
        let _ = n;
        out.iter()
            .map(|d| {
                // SAFETY: the shim always writes a terminated string
                let text = unsafe { std::ffi::CStr::from_ptr(d.text.as_ptr()) }.to_string_lossy().trim().to_string();
                Decode { hz: d.hz, dt: d.dt, score: d.score, text }
            })
            .collect()
    }
}


impl Drop for Decoder {
    fn drop(&mut self) {
        // SAFETY: made by sq_ft8_new, freed once
        unsafe { ffi::sq_ft8_free(self.0) }
    }
}

struct Slot {
    /// UTC ms
    start: i64,
    dial_hz: f64,
    samples: Vec<f32>,
}

/// Cuts audio into slots on the wall clock. Time comes from counting samples, set from the wall clock
/// at the first push and again when the two part by `DRIFT_SECS`.
struct Slicer {
    slot_ms: i64,
    /// UTC seconds of sample 0
    anchor: Option<f64>,
    count: u64,
    slot: Option<Slot>,
    /// false once the slot started late, the dial moved or the clock was set again
    whole: bool,
}

impl Slicer {
    fn new(slot_ms: i64) -> Self {
        Slicer { slot_ms, anchor: None, count: 0, slot: None, whole: false }
    }

    /// `now`: UTC seconds at the end of `samples`. Returns the slots completed.
    fn push(&mut self, samples: &[f32], now: f64, dial_hz: f64) -> Vec<Slot> {
        let mut done = Vec::new();
        let end = self.anchor.map(|a| a + (self.count + samples.len() as u64) as f64 / RATE as f64);
        if end.is_none_or(|e| (e - now).abs() > DRIFT_SECS) {
            self.anchor = Some(now - samples.len() as f64 / RATE as f64);
            self.count = 0;
            self.whole = false;
        }
        let anchor = self.anchor.unwrap();
        let len = (RATE as i64 * self.slot_ms / 1000) as usize;
        for &s in samples {
            let t = anchor + self.count as f64 / RATE as f64;
            self.count += 1;
            let start = (t * 1000.0 / self.slot_ms as f64).floor() as i64 * self.slot_ms;
            if self.slot.as_ref().is_none_or(|sl| sl.start != start) {
                if let (Some(sl), true) = (self.slot.take(), self.whole) {
                    done.push(sl);
                }
                let into = t - start as f64 / 1000.0;
                self.whole = into <= LATE_START_SECS;
                let lead = if self.whole { (into * RATE as f64).round() as usize } else { 0 };
                let mut v = Vec::with_capacity(len);
                v.resize(lead, 0.0);
                self.slot = Some(Slot { start, dial_hz, samples: v });
            }
            let sl = self.slot.as_mut().unwrap();
            if sl.dial_hz != dial_hz {
                self.whole = false;
            }
            if sl.samples.len() < len {
                sl.samples.push(s);
            }
        }
        done
    }
}

/// The engine's side: decimates, slices, and hands slots to the `ft8` thread.
pub struct Ft8 {
    down: Decimate<f32>,
    buf: Vec<f32>,
    slicer: Slicer,
    tx: Option<SyncSender<Slot>>,
    info: Arc<Mutex<Info>>,
    thread: Option<JoinHandle<()>>,
}

impl Ft8 {
    pub fn new(mode: Protocol) -> Self {
        let (tx, rx) = sync_channel::<Slot>(QUEUE);
        let info = Arc::new(Mutex::new(Info::default()));
        let shared = info.clone();
        let thread = std::thread::Builder::new()
            .name("ft8".into())
            .spawn(move || {
                let mut dec = Decoder::new(mode);
                for slot in rx {
                    let found = dec.decode(&slot.samples);
                    let slot_ms = slot.start;
                    let mut i = shared.lock().unwrap();
                    i.messages.retain(|m| m.slot_ms > slot_ms - KEEP_MS);
                    i.messages.extend(found.into_iter().map(|d| Message { mode, slot_ms, dial_hz: slot.dial_hz, hz: d.hz, dt: d.dt, score: d.score, text: d.text }));
                    i.slots += 1;
                    i.last_slot_ms = Some(slot_ms);
                }
            })
            .expect("spawn ft8 thread");
        Ft8 {
            down: Decimate::new(AUDIO_RATE as f32, 3_000.0, 5_500.0, (AUDIO_RATE / RATE) as usize),
            buf: Vec::new(),
            slicer: Slicer::new(mode.slot_ms()),
            tx: Some(tx),
            info,
            thread: Some(thread),
        }
    }

    /// USB audio at `AUDIO_RATE`, unsquelched, just demodulated with the dial at `dial_hz`.
    pub fn push(&mut self, pcm: &[f32], dial_hz: f64) {
        self.buf.clear();
        self.down.process(pcm, &mut self.buf);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
        for slot in self.slicer.push(&self.buf, now, dial_hz) {
            if let Some(tx) = &self.tx {
                // a decoder still busy with older slots loses this one rather than hold up the radio
                let _ = tx.try_send(slot);
            }
        }
    }

    pub fn info(&self) -> Info {
        self.info.lock().unwrap().clone()
    }
}


impl Drop for Ft8 {
    fn drop(&mut self) {
        self.tx.take();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// One FT8 or FT4 dial (USB carrier) to decode.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Dial {
    pub hz: f64,
    pub mode: Protocol,
}

/// The audio passband above a dial that the modes use (WSJT-X: 200–3000 Hz), and its middle.
const MID_HZ: f64 = 1_500.0;
const PASS_HZ: f32 = 1_500.0;
const STOP_HZ: f32 = 2_400.0;

/// A dial cut out of the capture: mixed so the passband's middle sits at 0 Hz, filtered to the passband and
/// decimated to 48 kHz, mixed back up so the passband is 0–3 kHz, and the real part is the USB audio.
struct Channel {
    dial: Dial,
    mixer: Mixer,
    filter: Decimate<C32>,
    up: Mixer,
    iq: Vec<C32>,
    pcm: Vec<f32>,
    ft8: Ft8,
}

/// Each dial has its own thread; a capture holds at most a few.
const MAX_DIALS: usize = 16;

/// Every dial asked for that lies inside the capture, decoded at once.
pub struct Dials {
    rate: u32,
    center: f64,
    chans: Vec<Channel>,
}

impl Dials {
    pub fn new(rate: u32) -> Self {
        Dials { rate, center: f64::NAN, chans: Vec::new() }
    }

    /// The dials to decode; a dial already decoding keeps its decoder (and its callsign table).
    pub fn set(&mut self, dials: &[Dial]) {
        let dials = &dials[..dials.len().min(MAX_DIALS)];
        self.chans.retain(|c| dials.contains(&c.dial));
        for d in dials {
            if !self.chans.iter().any(|c| c.dial == *d) {
                let factor = (self.rate / AUDIO_RATE) as usize;
                self.chans.push(Channel {
                    dial: *d,
                    mixer: Mixer::new(d.hz + MID_HZ - self.center, self.rate as f64),
                    filter: Decimate::new(self.rate as f32, PASS_HZ, STOP_HZ, factor),
                    up: Mixer::new(-MID_HZ, AUDIO_RATE as f64),
                    iq: Vec::new(),
                    pcm: Vec::new(),
                    ft8: Ft8::new(d.mode),
                });
            }
        }
        self.center = f64::NAN;
    }

    pub fn is_empty(&self) -> bool {
        self.chans.is_empty()
    }

    /// One block of the capture centred on `center`. A dial whose passband is not inside the capture is skipped;
    /// its slicer sets its clock again when it comes back.
    pub fn process(&mut self, iq: &[C32], center: f64) {
        let moved = center != self.center;
        self.center = center;
        let room = self.rate as f64 / 2.0 * 0.9;
        for c in &mut self.chans {
            let off = c.dial.hz + MID_HZ - center;
            if off.abs() + MID_HZ > room {
                continue;
            }
            if moved {
                c.mixer.set(off, self.rate as f64);
            }
            c.iq.clear();
            c.filter.process_mixed(iq, &mut c.mixer, &mut c.iq);
            c.up.process(&mut c.iq);
            c.pcm.clear();
            c.pcm.extend(c.iq.iter().map(|z| z.re));
            c.ft8.push(&c.pcm, c.dial.hz);
        }
    }

    /// Every dial's messages, and the newest slot any of them decoded.
    pub fn info(&self) -> Info {
        let mut out = Info::default();
        for c in &self.chans {
            let i = c.ft8.info();
            out.messages.extend(i.messages);
            out.slots += i.slots;
            out.last_slot_ms = out.last_slot_ms.max(i.last_slot_ms);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(path: &str) -> Vec<f32> {
        let b = std::fs::read(path).unwrap();
        // 16-bit mono PCM; the data chunk follows the 44-byte header in ft8_lib's samples
        b[44..].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0).collect()
    }

    const SAMPLE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/testdata/ft8_191111_110130.wav");

    #[test]
    fn decodes_ft8_libs_sample_slot() {
        let mut d = Decoder::new(Protocol::Ft8);
        let got = d.decode(&wav(SAMPLE));
        let texts: Vec<&str> = got.iter().map(|m| m.text.as_str()).collect();
        // WSJT-X's own list for this slot (testdata/…txt) has five; ft8_lib finds these four
        for want in ["CQ TA6CQ KN70", "CQ R7IW LN35", "CQ DX R6WA LN32", "OH3NIV ZS6S -03"] {
            assert!(texts.contains(&want), "missing {want}: {texts:?}");
        }
        let r7 = got.iter().find(|m| m.text == "CQ R7IW LN35").unwrap();
        assert!((r7.hz - 1291.0).abs() < 5.0, "{}", r7.hz);
    }

    #[test]
    fn slicer_cuts_on_the_utc_boundary_and_pads_the_start() {
        let mut s = Slicer::new(15_000);
        let block = RATE as usize / 10;
        // first sample lands 0.2 s into the slot that starts at 1500 s
        let mut now = 1500.2;
        let mut out = Vec::new();
        for _ in 0..160 {
            now += 0.1;
            out.extend(s.push(&vec![1.0; block], now, 14_074_000.0));
        }
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].start, 1_500_000);
        assert_eq!(out[0].samples.len(), 15 * RATE as usize);
        let lead = out[0].samples.iter().take_while(|&&x| x == 0.0).count();
        assert!((lead as i64 - (0.2 * RATE as f64) as i64).abs() <= 2, "{lead}");
    }

    #[test]
    fn a_late_start_or_a_retune_spoils_the_slot() {
        let mut s = Slicer::new(15_000);
        let block = RATE as usize / 10;
        let mut now = 1500.9; // started 0.8 s late: this slot is lost, the next is whole
        let mut out = Vec::new();
        for i in 0..460 {
            now += 0.1;
            // a retune 6 s into the third slot (1530)
            let dial = if i > 350 { 7_074_000.0 } else { 14_074_000.0 };
            out.extend(s.push(&vec![1.0; block], now, dial));
        }
        let starts: Vec<i64> = out.iter().map(|o| o.start).collect();
        assert_eq!(starts, vec![1_515_000]);
    }

    #[test]
    fn audio_through_the_engine_side_decodes() {
        // the sample slot, raised to 48 kHz by repeating each sample, through decimation and the thread
        let slot = wav(SAMPLE);
        let up: Vec<f32> = slot.iter().flat_map(|&x| [x; 4]).collect();
        let mut dec = Decimate::<f32>::new(AUDIO_RATE as f32, 3_000.0, 5_500.0, 4);
        let mut back = Vec::new();
        dec.process(&up, &mut back);
        let got = Decoder::new(Protocol::Ft8).decode(&back);
        assert!(got.iter().any(|m| m.text == "CQ R7IW LN35"), "{got:?}");
    }

    #[test]
    fn ft4_slots_are_half_as_long() {
        let mut s = Slicer::new(Protocol::Ft4.slot_ms());
        let block = RATE as usize / 10;
        let mut now = 1500.0;
        let mut out = Vec::new();
        for _ in 0..200 {
            now += 0.1;
            out.extend(s.push(&vec![1.0; block], now, 14_080_000.0));
        }
        let starts: Vec<i64> = out.iter().map(|o| o.start).collect();
        assert_eq!(starts, vec![1_500_000, 1_507_500]);
        assert_eq!(out[0].samples.len(), 90_000);
    }

    /// The sample slot as USB on `dial`, in a capture of `rate` centred on `center`: the audio made analytic (its
    /// negative frequencies removed), raised to `rate` by holding each sample, and shifted up to the dial.
    fn capture(audio: &[f32], rate: u32, center: f64, dial: f64) -> Vec<C32> {
        use rustfft::FftPlanner;
        let n = audio.len();
        let mut x: Vec<C32> = audio.iter().map(|&a| C32::new(a, 0.0)).collect();
        let mut p = FftPlanner::<f32>::new();
        p.plan_fft_forward(n).process(&mut x);
        for (k, v) in x.iter_mut().enumerate() {
            if k > n / 2 {
                *v = C32::new(0.0, 0.0);
            } else if k > 0 {
                *v *= 2.0;
            }
        }
        p.plan_fft_inverse(n).process(&mut x);
        let up = (rate / RATE) as usize;
        let step = std::f64::consts::TAU * (dial - center) / rate as f64;
        x.iter()
            .flat_map(|&v| std::iter::repeat_n(v / n as f32, up))
            .enumerate()
            .map(|(i, v)| {
                let ph = (step * i as f64) % std::f64::consts::TAU;
                v * C32::new(ph.cos() as f32, ph.sin() as f32)
            })
            .collect()
    }

    #[test]
    fn a_dial_off_the_tuned_frequency_decodes_from_the_capture() {
        // 240 kHz capture centred 40 kHz below the dial, as the engine sees 14.074 while tuned elsewhere on 20 m
        let rate = 240_000;
        let (center, dial) = (14_034_000.0, 14_074_000.0);
        let iq = capture(&wav(SAMPLE), rate, center, dial);
        let mut ch = Channel {
            dial: Dial { hz: dial, mode: Protocol::Ft8 },
            mixer: Mixer::new(dial + MID_HZ - center, rate as f64),
            filter: Decimate::new(rate as f32, PASS_HZ, STOP_HZ, (rate / AUDIO_RATE) as usize),
            up: Mixer::new(-MID_HZ, AUDIO_RATE as f64),
            iq: Vec::new(),
            pcm: Vec::new(),
            ft8: Ft8::new(Protocol::Ft8),
        };
        let mut audio = Vec::new();
        for block in iq.chunks(24_000) {
            ch.iq.clear();
            ch.filter.process_mixed(block, &mut ch.mixer, &mut ch.iq);
            ch.up.process(&mut ch.iq);
            audio.extend(ch.iq.iter().map(|z| z.re));
        }
        let mut down = Decimate::<f32>::new(AUDIO_RATE as f32, 3_000.0, 5_500.0, 4);
        let mut back = Vec::new();
        down.process(&audio, &mut back);
        let got = Decoder::new(Protocol::Ft8).decode(&back);
        let r7 = got.iter().find(|m| m.text == "CQ R7IW LN35").unwrap_or_else(|| panic!("{got:?}"));
        assert!((r7.hz - 1291.0).abs() < 5.0, "{}", r7.hz);
    }
}
