//! The radio's sound as one stream for listeners on other computers: 20 ms packets, encoded once however many listen.
//!
//! A packet is a kind, a `u16` length (little endian) and that many bytes. `Caster` is the radio's end, `Reader` the
//! listener's.

use crate::playback::{OpusDec, MAX_FRAME};
use crate::record::{Opus, FRAME, MAX_PACKET};
use anyhow::{bail, Result};
use std::collections::VecDeque;
use std::io::Read;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

pub const OPUS: u8 = 0;
/// 16-bit mono, for a computer without libopus.
pub const PCM: u8 = 1;
/// What came before is another station.
pub const CUT: u8 = 2;
/// 20 ms of silence, so a closed squelch is not taken for a break.
pub const QUIET: u8 = 3;
/// Packets were left out, because the listener fell too far behind.
pub const GAP: u8 = 4;

/// Good enough for FM music in mono.
const BITRATE: i32 = 64_000;
const FRAME_TIME: Duration = Duration::from_millis(20);
/// The radio gives nothing between calls: after this long that is silence.
const STILL: Duration = Duration::from_millis(100);
/// Kept for a listener whose link is stuck, 3 s; older packets are dropped.
const MOST_WAITING: usize = 150;

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

type Packet = Arc<[u8]>;

fn packet(kind: u8, body: &[u8]) -> Packet {
    let mut p = vec![kind];
    p.extend_from_slice(&(body.len() as u16).to_le_bytes());
    p.extend_from_slice(body);
    p.into()
}

struct Waiting {
    packets: VecDeque<Packet>,
    pcm: bool,
    shut: bool,
}

/// One listener's end of the cast. Dropping it stops the packets.
pub struct Line(Arc<(Mutex<Waiting>, Condvar)>);

impl Line {
    /// Everything waiting; empty after `wait` with nothing, `None` once the cast has ended or `shut` was called.
    pub fn next(&self, wait: Duration) -> Option<Vec<u8>> {
        let (m, c) = &*self.0;
        let (mut w, _) = c.wait_timeout_while(locked(m), wait, |w| w.packets.is_empty() && !w.shut).unwrap_or_else(|e| e.into_inner());
        (!w.shut).then(|| w.packets.drain(..).flat_map(|p| p.to_vec()).collect())
    }
}

type Lines = Arc<Mutex<Vec<Weak<(Mutex<Waiting>, Condvar)>>>>;

/// Takes the sound in and gives it to every `Line`.
pub struct Caster {
    tx: Sender<Option<Vec<f32>>>,
    lines: Lines,
}

impl Default for Caster {
    fn default() -> Self {
        let (tx, rx) = channel();
        let lines = Lines::default();
        let to = lines.clone();
        std::thread::Builder::new().name("cast".into()).spawn(move || cast(rx, to)).expect("a thread");
        Caster { tx, lines }
    }
}

impl Caster {
    /// What `Sound::Tap` calls: samples, or `None` when what came before is stale.
    pub fn tap(&self) -> impl Fn(Option<&[f32]>) + Send + 'static {
        let tx = self.tx.clone();
        move |s| {
            let _ = tx.send(s.map(<[f32]>::to_vec));
        }
    }

    pub fn listen(&self, pcm: bool) -> Line {
        let l = Arc::new((Mutex::new(Waiting { packets: VecDeque::new(), pcm, shut: false }), Condvar::new()));
        locked(&self.lines).push(Arc::downgrade(&l));
        Line(l)
    }
}

/// Cuts the sound into frames and packs each once per form asked for.
struct Packer {
    opus: Option<Opus>,
    part: Vec<f32>,
    was_silent: bool,
}

impl Packer {
    fn frame(&mut self, frame: &[f32; FRAME], lines: &[Line]) {
        // the first silent frame still goes out whole: it carries the end of the sound before it
        let silent = frame.iter().all(|s| *s == 0.0);
        if std::mem::replace(&mut self.was_silent, silent) && silent {
            return give(lines, |_| Some(packet(QUIET, &[])));
        }
        let wants = |pcm: bool| lines.iter().any(|l| locked(&l.0 .0).pcm == pcm);
        let opus = match &mut self.opus {
            Some(o) if wants(false) => o.encode(frame, &mut [0; MAX_PACKET]).ok().map(|b| packet(OPUS, &b)),
            _ => None,
        };
        let pcm = (wants(true) || opus.is_none()).then(|| {
            let b: Vec<u8> = frame.iter().flat_map(|s| ((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).to_le_bytes()).collect();
            packet(PCM, &b)
        });
        give(lines, |as_pcm| if as_pcm { pcm.clone() } else { opus.clone().or_else(|| pcm.clone()) });
    }

    fn push(&mut self, samples: &[f32], lines: &[Line]) {
        self.part.extend_from_slice(samples);
        let part = std::mem::take(&mut self.part);
        let whole = part.chunks_exact(FRAME);
        self.part = whole.remainder().to_vec();
        for f in whole {
            self.frame(f.try_into().unwrap(), lines);
        }
    }
}

fn give(lines: &[Line], of: impl Fn(bool) -> Option<Packet>) {
    for l in lines {
        let mut w = locked(&l.0 .0);
        if let Some(p) = of(w.pcm) {
            if p[0] == CUT {
                w.packets.clear();
            }
            if w.packets.len() >= MOST_WAITING {
                // a cut in what is dropped still counts
                let cut = w.packets.iter().any(|p| p[0] == CUT);
                let half = w.packets.len() / 2;
                w.packets.drain(..half);
                w.packets.push_front(packet(if cut { CUT } else { GAP }, &[]));
            }
            w.packets.push_back(p);
        }
        l.0 .1.notify_one();
    }
}

fn cast(rx: Receiver<Option<Vec<f32>>>, lines: Lines) {
    let mut packer = Packer { opus: Opus::open(BITRATE).map_err(|e| eprintln!("sound goes out uncompressed: {e:#}")).ok(), part: vec![], was_silent: false };
    // sound is owed up to here; silence makes up what the radio does not give
    let mut until = Instant::now();
    loop {
        let got = rx.recv_timeout(FRAME_TIME);
        let now: Vec<Line> = {
            let mut all = locked(&lines);
            all.retain(|l| l.strong_count() > 0);
            all.iter().filter_map(Weak::upgrade).map(Line).collect()
        };
        match got {
            Ok(None) => {
                packer.part.clear();
                give(&now, |_| Some(packet(CUT, &[])));
            }
            // the radio gives empty pieces between calls: they pay for no time
            Ok(Some(s)) => {
                until += Duration::from_secs_f64(s.len() as f64 / 48_000.0);
                if now.is_empty() {
                    packer.part.clear();
                } else {
                    packer.push(&s, &now);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                now.iter().for_each(|l| {
                    locked(&l.0 .0).shut = true;
                    l.0 .1.notify_one();
                });
                return;
            }
        }
        if now.is_empty() {
            until = Instant::now();
        }
        while until + STILL < Instant::now() {
            packer.push(&[0.0; FRAME], &now);
            until += FRAME_TIME;
        }
    }
}

/// What a listener hears of the stream.
pub enum Heard<'a> {
    Sound(&'a [f32]),
    Cut,
    Gap,
}

/// Unpacks the stream.
pub struct Reader {
    opus: Option<OpusDec>,
    out: Box<[f32; MAX_FRAME]>,
    body: Vec<u8>,
}

impl Default for Reader {
    fn default() -> Self {
        Reader { opus: OpusDec::open().ok(), out: Box::new([0.0; MAX_FRAME]), body: vec![] }
    }
}

impl Reader {
    /// What to ask the radio for: PCM when this computer cannot unpack Opus.
    pub fn form(&self) -> &'static str {
        if self.opus.is_some() { "opus" } else { "pcm" }
    }

    /// The next packet; waits for it.
    pub fn next(&mut self, from: &mut impl Read) -> Result<Heard<'_>> {
        let mut head = [0; 3];
        from.read_exact(&mut head)?;
        self.body.resize(u16::from_le_bytes([head[1], head[2]]) as usize, 0);
        from.read_exact(&mut self.body)?;
        let n = match (head[0], &mut self.opus) {
            (OPUS, Some(o)) => o.decode(&self.body, &mut self.out)?,
            (PCM, _) => {
                let n = (self.body.len() / 2).min(MAX_FRAME);
                for (s, b) in self.out.iter_mut().zip(self.body.chunks_exact(2)) {
                    *s = i16::from_le_bytes([b[0], b[1]]) as f32 / i16::MAX as f32;
                }
                n
            }
            (QUIET, _) => {
                self.out[..FRAME].fill(0.0);
                FRAME
            }
            (CUT, o) => {
                if let Some(o) = o {
                    o.reset();
                }
                return Ok(Heard::Cut);
            }
            (GAP, _) => return Ok(Heard::Gap),
            (kind, _) => bail!("a packet of unknown kind {kind}"),
        };
        Ok(Heard::Sound(&self.out[..n]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gather(l: &Line, secs: f64) -> Vec<u8> {
        let end = Instant::now() + Duration::from_secs_f64(secs);
        let mut all = vec![];
        while Instant::now() < end {
            all.extend(l.next(Duration::from_millis(10)).unwrap());
        }
        all
    }

    fn hear(bytes: &[u8]) -> (Vec<f32>, usize) {
        let (mut r, mut from, mut out, mut cuts) = (Reader::default(), bytes, vec![], 0);
        while let Ok(h) = r.next(&mut from) {
            match h {
                Heard::Sound(s) => out.extend_from_slice(s),
                Heard::Cut => cuts += 1,
                Heard::Gap => panic!("a gap"),
            }
        }
        (out, cuts)
    }

    fn loudness(s: &[f32]) -> f32 {
        (s.iter().map(|x| x * x).sum::<f32>() / s.len() as f32).sqrt()
    }

    #[test]
    fn every_listener_hears_the_tone_in_its_own_form() {
        let cast = Caster::default();
        let (a, b) = (cast.listen(false), cast.listen(true));
        let tone: Vec<f32> = (0..48_000).map(|i| (i as f32 * 0.0576).sin() * 0.5).collect();
        let tap = cast.tap();
        tone.chunks(1600).for_each(|c| tap(Some(c)));
        for (l, small) in [(a, Reader::default().form() == "opus"), (b, false)] {
            let bytes = gather(&l, 0.08);
            assert_eq!(bytes.len() < 12_000, small, "{}", bytes.len());
            let (out, _) = hear(&bytes);
            assert!(out.len() >= 47_000, "{}", out.len());
            assert!((loudness(&out[4800..43_200]) - 0.354).abs() < 0.02, "{}", loudness(&out));
        }
    }

    #[test]
    fn nothing_from_the_radio_is_silence_on_time() {
        let cast = Caster::default();
        let l = cast.listen(false);
        let (out, _) = hear(&gather(&l, 1.0));
        assert!((0.75..1.0).contains(&(out.len() as f64 / 48_000.0)), "{}", out.len());
        assert!(loudness(&out) < 1e-4);
    }

    #[test]
    fn empty_pieces_from_the_radio_do_not_shorten_the_silence() {
        let c = Caster::default();
        let (l, tap) = (c.listen(false), c.tap());
        let (start, mut frames) = (Instant::now(), 0);
        while start.elapsed() < Duration::from_secs(2) {
            tap(Some(&[]));
            std::thread::sleep(Duration::from_millis(33));
            frames += l.next(Duration::ZERO).unwrap().iter().filter(|b| **b == QUIET).count();
        }
        assert!((85..=100).contains(&frames), "{frames} frames in 2 s");
    }

    #[test]
    fn a_new_station_drops_what_was_waiting() {
        let cast = Caster::default();
        let (l, tap) = (cast.listen(true), cast.tap());
        tap(Some(&[0.5; 9600]));
        tap(None);
        tap(Some(&[0.1; 960]));
        std::thread::sleep(Duration::from_millis(50));
        let (out, cuts) = hear(&l.next(Duration::ZERO).unwrap());
        assert_eq!((out.len(), cuts), (960, 1));
        assert!((out[0] - 0.1).abs() < 0.001);
    }

    #[test]
    fn a_stuck_listener_loses_the_oldest_and_is_told() {
        let cast = Caster::default();
        let (l, tap) = (cast.listen(true), cast.tap());
        (0..200).for_each(|_| tap(Some(&[0.5; 960])));
        std::thread::sleep(Duration::from_millis(50));
        let bytes = l.next(Duration::ZERO).unwrap();
        assert_eq!(bytes[0], GAP);
        assert!(bytes.len() <= (MOST_WAITING + 1) * (3 + 2 * FRAME));
    }

    #[test]
    fn the_end_of_the_cast_ends_the_line() {
        let cast = Caster::default();
        let l = cast.listen(false);
        drop(cast);
        std::thread::sleep(Duration::from_millis(50));
        assert!(l.next(Duration::from_secs(1)).is_none());
    }
}
