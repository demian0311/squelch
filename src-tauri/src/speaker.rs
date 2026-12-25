//! What another computer's radio sounds like here: its stream through the cushion, or one of its recordings, to this
//! computer's speaker. The shell plays it because WebKit on Linux has no sound without extra GStreamer packages.

use crate::remote::{apart, locked, recording, Radios};
use anyhow::{Context, Result};
use radio::aircast::{Heard, Reader};
use radio::audio::AudioOut;
use radio::cushion::Cushion;
use radio::playback::{Player, Playing};
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::State;

/// No sound device: asked again after this long.
const RETRY: Duration = Duration::from_secs(5);
/// Kept in the speaker's own queue, seconds; what waits in the cushion can still be thrown away or stretched.
const QUEUED: f64 = 0.12;
const FEED_EVERY: Duration = Duration::from_millis(20);
/// The stream never pauses for longer than its silence packets are apart, so this long without one is a lost link.
const SILENT_LINK: Duration = Duration::from_secs(5);
const AGAIN_IN: Duration = Duration::from_millis(700);

#[derive(Default)]
pub struct Speaker(Mutex<Inner>);

struct Inner {
    out: Option<AudioOut>,
    volume: f32,
    failed: Option<Instant>,
    cushion: Cushion,
    /// The radio and the page the stream is for; none while it is closed.
    from: Option<(String, String)>,
    /// Counts the streams asked for, so an old one ends by itself.
    stream: u64,
    /// The sound comes; for the page's link chip.
    coming: bool,
    /// A recording, in place of the live sound.
    roll: Option<Roll>,
    /// Counts the recordings asked for, so one that arrives late does not play over a newer one.
    asked: u64,
    feeding: bool,
}

impl Default for Inner {
    fn default() -> Self {
        Inner { out: None, volume: 0.7, failed: None, cushion: Cushion::default(), from: None, stream: 0, coming: false, roll: None, asked: 0, feeding: false }
    }
}

/// A recording of the other radio, played here. The page is told what is heard, which is behind what is decoded.
struct Roll {
    player: Player,
    paused: bool,
    /// Its last sample was heard.
    done: bool,
}

impl Roll {
    fn rolling(&self) -> bool {
        !self.paused && !self.done
    }
    /// `queued`: seconds of it the speaker still holds.
    fn info(&self, queued: f64) -> Playing {
        let p = self.player.info();
        let secs = if self.done { p.len_secs } else if self.paused { p.secs } else { (p.secs - queued).max(0.0) };
        Playing { secs, paused: self.paused, done: self.done, ..p }
    }
    fn go(&mut self, secs: f64, paused: bool) -> Result<()> {
        (self.paused, self.done) = (paused, false);
        self.player.seek(secs.clamp(0.0, self.player.info().len_secs))
    }
}

/// Seconds on a steady clock.
fn now() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64()
}

impl Inner {
    fn queued(&self) -> Option<f64> {
        self.out.as_ref().map_or(Some(0.0), AudioOut::queued)
    }
    fn rolling(&self) -> bool {
        self.roll.as_ref().is_some_and(Roll::rolling)
    }
    fn clear(&self) {
        if let Some(a) = &self.out {
            a.clear();
        }
    }
    fn push(&mut self, samples: &[f32]) {
        if self.out.is_none() && self.failed.is_none_or(|t| t.elapsed() > RETRY) {
            match AudioOut::open() {
                Ok(a) => (self.out, self.failed) = (Some(a), None),
                Err(e) => {
                    eprintln!("no sound: {e:#}");
                    self.failed = Some(Instant::now());
                }
            }
        }
        if let Some(a) = &self.out {
            a.push(samples, self.volume);
        }
    }

    /// Fills the speaker's queue. Without a speaker the sound passes unheard, a step at a time.
    fn feed(&mut self) {
        // a device that went away never empties its queue
        if self.out.as_ref().is_some_and(AudioOut::lost) {
            self.out = None;
        }
        let Some(mut queued) = self.queued() else { return };
        let mut out = Vec::new();
        while queued < QUEUED {
            out.clear();
            match &mut self.roll {
                Some(r) if r.rolling() => {
                    r.player.fill(&mut out, radio::cushion::STEP);
                    // the queue runs empty a little before the last of it is heard, less than anyone sees
                    r.done = r.player.done && out.is_empty() && queued <= 0.0;
                }
                _ => _ = self.cushion.take(&mut out, now(), queued),
            }
            if out.is_empty() {
                return;
            }
            self.push(&out);
            if self.out.is_none() {
                return;
            }
            queued += out.len() as f64 / radio::demod::AUDIO_RATE as f64;
        }
    }
}

impl Speaker {
    /// Keeps the speaker fed while there is anything to play.
    fn run(self: &Arc<Self>, i: &mut Inner) {
        if std::mem::replace(&mut i.feeding, true) {
            return;
        }
        let me = self.clone();
        std::thread::spawn(move || loop {
            {
                let mut i = locked(&me.0);
                if i.from.is_none() && !i.rolling() {
                    i.feeding = false;
                    return;
                }
                i.feed();
            }
            std::thread::sleep(FEED_EVERY);
        });
    }

    /// Opens the radio's stream for the page `from`, or closes it.
    fn listen(self: &Arc<Self>, radios: &Arc<Radios>, from: Option<(String, String)>) {
        let mut i = locked(&self.0);
        if i.from == from {
            return;
        }
        i.stream += 1;
        i.coming = false;
        i.cushion.cut();
        i.cushion.again();
        if !i.rolling() {
            i.clear();
        }
        i.from = from.clone();
        let Some((id, viewer)) = from else { return };
        self.run(&mut i);
        let (me, radios, stream) = (self.clone(), radios.clone(), i.stream);
        std::thread::spawn(move || {
            while me.stream(&radios, &id, &viewer, stream).is_err() {
                {
                    let mut i = locked(&me.0);
                    if i.stream != stream {
                        return;
                    }
                    i.coming = false;
                    i.cushion.again();
                }
                std::thread::sleep(AGAIN_IN);
            }
        });
    }

    /// Fills the cushion until the link fails, or another stream is asked for.
    fn stream(&self, radios: &Radios, id: &str, viewer: &str, stream: u64) -> Result<()> {
        let mut reader = Reader::default();
        let mut from = radios.sound(id, viewer, reader.form(), SILENT_LINK)?;
        loop {
            let heard = reader.next(&mut from)?;
            let mut i = locked(&self.0);
            if i.stream != stream {
                return Ok(());
            }
            i.coming = true;
            match heard {
                Heard::Sound(s) => i.cushion.put(s, now()),
                Heard::Gap => i.cushion.again(),
                Heard::Cut => {
                    i.cushion.cut();
                    if !i.rolling() {
                        i.clear();
                    }
                }
            }
        }
    }

    /// Stops the recording; the number names the one asked for next.
    fn stop(&self) -> u64 {
        let mut i = locked(&self.0);
        if i.roll.take().is_some() {
            i.clear();
        }
        i.asked += 1;
        i.asked
    }

    /// The page leaves this radio.
    pub fn hush(self: &Arc<Self>, radios: &Arc<Radios>) {
        self.stop();
        self.listen(radios, None);
    }

    /// Plays until another recording is asked for.
    fn roll(self: &Arc<Self>, path: &Path, asked: u64) -> Result<()> {
        let player = Player::open(path)?;
        let mut i = locked(&self.0);
        if i.asked == asked {
            i.clear();
            i.roll = Some(Roll { player, paused: false, done: false });
            self.run(&mut i);
        }
        Ok(())
    }

    fn go(self: &Arc<Self>, secs: Option<f64>, paused: Option<bool>) -> Result<()> {
        let mut i = locked(&self.0);
        let queued = i.queued().unwrap_or(0.0);
        let Some(r) = &mut i.roll else { return Ok(()) };
        let at = r.info(queued);
        let done = r.go(secs.unwrap_or(if at.done { 0.0 } else { at.secs }), paused.unwrap_or(at.paused));
        i.clear();
        self.run(&mut i);
        done
    }
}

/// What the page shows about the sound.
#[derive(Serialize)]
pub struct SoundNow {
    play: Option<Playing>,
    /// Seconds behind the radio.
    held: f64,
    weak: bool,
    breaks: u32,
    coming: bool,
}

#[tauri::command]
pub fn radio_sound(speaker: State<'_, Arc<Speaker>>) -> SoundNow {
    let i = locked(&speaker.0);
    let queued = i.queued().unwrap_or(0.0);
    let h = i.cushion.health(now(), if i.rolling() { 0.0 } else { queued });
    SoundNow { play: i.roll.as_ref().map(|r| r.info(queued)), held: h.held, weak: h.weak, breaks: h.breaks, coming: i.coming }
}

/// Opens the sound of the radio `id` for the page `viewer`; none closes it, and the radio may rest.
#[tauri::command]
pub fn radio_listen(radios: State<'_, Arc<Radios>>, speaker: State<'_, Arc<Speaker>>, id: String, viewer: Option<String>) {
    let viewer = viewer.filter(|v| v.bytes().all(|b| b.is_ascii_alphanumeric()));
    speaker.listen(radios.inner(), viewer.map(|v| (id, v)));
}

#[tauri::command]
pub fn radio_volume(speaker: State<'_, Arc<Speaker>>, volume: f32) {
    locked(&speaker.0).volume = volume.clamp(0.0, 1.0);
}

/// Plays one of the radio's recordings on this computer in place of the live sound; none stops it.
#[tauri::command]
pub async fn radio_play(radios: State<'_, Arc<Radios>>, speaker: State<'_, Arc<Speaker>>, id: String, file: Option<String>) -> Result<(), String> {
    let (r, speaker) = (radios.inner().clone(), speaker.inner().clone());
    let asked = speaker.stop();
    apart(move || {
        let Some(file) = file else { return Ok(()) };
        let (_, bytes) = recording(&r, &id, &file)?;
        // whole, so a seek needs nothing from the radio; the player opens it again for each seek
        let dir = dirs::cache_dir().context("no cache directory")?.join("squelch");
        std::fs::create_dir_all(&dir)?;
        let (path, part) = (dir.join("playing.opus"), dir.join("playing.part"));
        std::fs::write(&part, bytes)?;
        std::fs::rename(&part, &path)?;
        speaker.roll(&path, asked)
    })
    .await
}

#[tauri::command]
pub fn radio_play_pause(speaker: State<'_, Arc<Speaker>>, paused: bool) -> Result<(), String> {
    speaker.go(None, Some(paused)).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn radio_play_seek(speaker: State<'_, Arc<Speaker>>, secs: f64) -> Result<(), String> {
    speaker.go(Some(secs), None).map_err(|e| format!("{e:#}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use radio::demod::AUDIO_RATE;

    #[test]
    fn a_recording_keeps_the_time_of_what_is_heard() {
        let dir = std::env::temp_dir().join(format!("squelch-roll-{}", std::process::id()));
        let rec = radio::record::Recorder::start(dir.clone(), 101.1e6, radio::demod::Mode::Wfm);
        rec.push(&vec![0.1; 3 * AUDIO_RATE as usize]);
        drop(rec);
        let path = std::fs::read_dir(&dir).unwrap().next().unwrap().unwrap().path();
        let mut r = Roll { player: Player::open(&path).unwrap(), paused: false, done: false };
        r.player.fill(&mut vec![], AUDIO_RATE as usize);
        assert!((r.info(0.1).secs - 0.9).abs() < 0.001);
        // paused where it was heard, not where it was decoded
        r.go(0.9, true).unwrap();
        let i = r.info(0.1);
        assert!(i.paused && !r.rolling() && (i.secs - 0.9).abs() < 0.021, "{}", i.secs);
        r.go(2.5, false).unwrap();
        r.player.fill(&mut vec![], AUDIO_RATE as usize);
        // all of it is decoded, but not yet heard
        assert!(r.player.done && !r.info(0.1).done && r.info(0.1).secs < 3.0);
        r.done = true;
        assert!(r.info(0.1).secs >= 2.99);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
