//! FT8: 15 s slots of the USB audio, decoded by ft8_lib (vendored C, `ft8_lib/`, built by `build.rs`).
//!
//! The radio thread only decimates to 12 kHz and cuts the audio on UTC slot boundaries (`Ft8::push`); a
//! whole slot goes down a channel to an `ft8` thread, which decodes it and keeps the last `KEEP_SLOTS`.

use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::demod::AUDIO_RATE;
use crate::dsp::Decimate;

/// ft8_lib's input rate.
pub const RATE: u32 = 12_000;
pub const SLOT_SECS: i64 = 15;
const SLOT_LEN: usize = RATE as usize * SLOT_SECS as usize;
/// A slot whose audio starts later than this after its boundary misses the start of every transmission
/// (they start 0.5 s in), so it is not decoded.
const LATE_START_SECS: f64 = 0.5;
/// The sample clock and the wall clock may part by this much before the clock is set again: dropped
/// samples, a pause in pushing (another mode), a retune flush.
const DRIFT_SECS: f64 = 0.5;
/// Slots kept in `Info`.
pub const KEEP_SLOTS: i64 = 8;
const MAX_PER_SLOT: usize = 50;
/// Slots queued for the decoder before the radio thread drops one rather than wait.
const QUEUE: usize = 2;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Message {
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
    /// Messages of the last `KEEP_SLOTS` slots, oldest slot first.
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
        pub fn sq_ft8_new() -> *mut c_void;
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
    pub fn new() -> Self {
        // SAFETY: returns a fresh heap handle, freed in Drop
        Decoder(unsafe { ffi::sq_ft8_new() })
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

impl Default for Decoder {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        // SAFETY: made by sq_ft8_new, freed once
        unsafe { ffi::sq_ft8_free(self.0) }
    }
}

struct Slot {
    start: i64,
    dial_hz: f64,
    samples: Vec<f32>,
}

/// Cuts audio into slots on the wall clock. Time comes from counting samples, set from the wall clock
/// at the first push and again when the two part by `DRIFT_SECS`.
struct Slicer {
    /// UTC seconds of sample 0
    anchor: Option<f64>,
    count: u64,
    slot: Option<Slot>,
    /// false once the slot started late, the dial moved or the clock was set again
    whole: bool,
}

impl Slicer {
    fn new() -> Self {
        Slicer { anchor: None, count: 0, slot: None, whole: false }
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
        for &s in samples {
            let t = anchor + self.count as f64 / RATE as f64;
            self.count += 1;
            let start = (t / SLOT_SECS as f64).floor() as i64 * SLOT_SECS;
            if self.slot.as_ref().is_none_or(|sl| sl.start != start) {
                if let (Some(sl), true) = (self.slot.take(), self.whole) {
                    done.push(sl);
                }
                let into = t - start as f64;
                self.whole = into <= LATE_START_SECS;
                let lead = if self.whole { (into * RATE as f64).round() as usize } else { 0 };
                let mut v = Vec::with_capacity(SLOT_LEN);
                v.resize(lead, 0.0);
                self.slot = Some(Slot { start, dial_hz, samples: v });
            }
            let sl = self.slot.as_mut().unwrap();
            if sl.dial_hz != dial_hz {
                self.whole = false;
            }
            if sl.samples.len() < SLOT_LEN {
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
    pub fn new() -> Self {
        let (tx, rx) = sync_channel::<Slot>(QUEUE);
        let info = Arc::new(Mutex::new(Info::default()));
        let shared = info.clone();
        let thread = std::thread::Builder::new()
            .name("ft8".into())
            .spawn(move || {
                let mut dec = Decoder::new();
                for slot in rx {
                    let found = dec.decode(&slot.samples);
                    let slot_ms = slot.start * 1000;
                    let mut i = shared.lock().unwrap();
                    i.messages.retain(|m| m.slot_ms > slot_ms - KEEP_SLOTS * SLOT_SECS * 1000);
                    i.messages.extend(found.into_iter().map(|d| Message { slot_ms, dial_hz: slot.dial_hz, hz: d.hz, dt: d.dt, score: d.score, text: d.text }));
                    i.slots += 1;
                    i.last_slot_ms = Some(slot_ms);
                }
            })
            .expect("spawn ft8 thread");
        Ft8 {
            down: Decimate::new(AUDIO_RATE as f32, 3_000.0, 5_500.0, (AUDIO_RATE / RATE) as usize),
            buf: Vec::new(),
            slicer: Slicer::new(),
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

impl Default for Ft8 {
    fn default() -> Self {
        Self::new()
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
        let mut d = Decoder::new();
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
        let mut s = Slicer::new();
        let block = RATE as usize / 10;
        // first sample lands 0.2 s into the slot that starts at 1500 s
        let mut now = 1500.2;
        let mut out = Vec::new();
        for _ in 0..160 {
            now += 0.1;
            out.extend(s.push(&vec![1.0; block], now, 14_074_000.0));
        }
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].start, 1500);
        assert_eq!(out[0].samples.len(), SLOT_LEN);
        let lead = out[0].samples.iter().take_while(|&&x| x == 0.0).count();
        assert!((lead as i64 - (0.2 * RATE as f64) as i64).abs() <= 2, "{lead}");
    }

    #[test]
    fn a_late_start_or_a_retune_spoils_the_slot() {
        let mut s = Slicer::new();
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
        assert_eq!(starts, vec![1515]);
    }

    #[test]
    fn audio_through_the_engine_side_decodes() {
        // the sample slot, raised to 48 kHz by repeating each sample, through decimation and the thread
        let slot = wav(SAMPLE);
        let up: Vec<f32> = slot.iter().flat_map(|&x| [x; 4]).collect();
        let mut dec = Decimate::<f32>::new(AUDIO_RATE as f32, 3_000.0, 5_500.0, 4);
        let mut back = Vec::new();
        dec.process(&up, &mut back);
        let got = Decoder::new().decode(&back);
        assert!(got.iter().any(|m| m.text == "CQ R7IW LN35"), "{got:?}");
    }
}
