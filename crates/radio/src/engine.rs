//! The receive loop: reads the dongle, produces spectrum rows, finds signals and plays audio.

use anyhow::{bail, Result};
use crate::acars::Acars;
use crate::meters::Meters;
use crate::adsb::Adsb;
use crate::audio::{AudioOut, Sound};
use crate::playback::Player;
use crate::record::Recorder;
use crate::demod::{Demodulator, Mode, AUDIO_RATE};
use crate::detect::{detect, Detected};
use crate::device::{Gain, IqSource, RtlSdr, SimSignal, SimSource, DIRECT_BELOW_HZ};
use crate::dsp::{u8_to_iq, Mixer, C32};
use crate::hd::{Hd, HdImage, HdInfo};
use crate::look::{BandLook, Hop};
use crate::dmr::Dmr;
use crate::p25::P25;
use crate::repscan::{Play, RepeaterChannel, RepeaterScan};
use crate::spectrum::{Floor, Spectrum};
use crate::sonde::{all_decoders, Scanner, Sonde};
use crate::squelch::Squelch;
use serde::Serialize;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub const SAMPLE_RATE: u32 = 2_400_000;
pub const FFT_SIZE: usize = 2048;
pub const ROWS_PER_SEC: u32 = 30;
/// Spectrum rows are sent as bytes: 0 is `floor - BELOW_FLOOR_DB`, 255 is `RANGE_DB` above that.
pub const BELOW_FLOOR_DB: f32 = 8.0;
pub const RANGE_DB: f32 = 60.0;
/// In direct sampling, nothing this close to the capture centre counts as a signal: the DC spike's width.
const DIRECT_DC_SKIP_HZ: f64 = 10_000.0;
/// Signals must stand this far above the noise floor to be reported.
pub const DETECT_DB: f32 = 8.0;
const READ_BYTES: usize = 131_072;
/// Seconds of a strong FM station that make one crystal measurement.
const MEASURE_SECS: f64 = 5.0;
/// An FM station must be this far above the floor to measure the crystal on.
const MEASURE_SNR_DB: f32 = 20.0;
/// Broadcast FM channel spacing; a station tuned on this grid is a known frequency.
const FM_GRID_HZ: f64 = 100_000.0;

#[derive(Debug, Clone)]
pub enum Command {
    /// Hardware centre and the frequency being listened to, both in Hz.
    Tune { center_hz: f64, tuned_hz: f64 },
    SetMode(Mode),
    SetGain(Gain),
    SetVolume(f32),
    SetPlaying(bool),
    /// Start or stop recording what is heard to a file (`record::info` says which).
    Record(bool),
    /// Play this recording from the start in place of the live sound, or `None` to stop and let it back.
    Play(Option<std::path::PathBuf>),
    PlayPause(bool),
    /// Jump to this many seconds into the recording being played.
    PlaySeek(f64),
    /// Mute below this many dB above the floor; `None` turns squelch off.
    SetSquelch(Option<f32>),
    /// Run the radiosonde decoders on every narrow signal in the capture.
    SetSondes(bool),
    /// Decode ACARS on every US channel in the capture.
    SetAcars(bool),
    /// Read the utility meters anywhere in the capture.
    SetMeters(bool),
    /// Decode AIS (ships) on both channels when they are in the capture.
    SetShips(bool),
    /// Decode APRS (hams' positions and weather) when its channel is in the capture.
    SetAprs(bool),
    /// Record both AIS channels to a file in the ship log's folder while Ships decoding is on (`ais::tape`).
    SetShipsTape(bool),
    /// Decode FT8/FT4 on these dials wherever they sit in the capture, whatever is tuned; empty stops it.
    Ft8Dials(Vec<crate::ft8::Dial>),
    /// Read CW (Morse) in the tuned USB or LSB audio.
    SetCw(bool),
    /// Decode aircraft broadcasts (ADS-B) across the whole capture; the capture should sit on 1090 MHz.
    SetAdsb(bool),
    /// Share the dongle between aircraft broadcasts and aircraft messages, this many seconds on each, or stop.
    AirTurns(Option<(f64, f64)>),
    /// Hop across these ranges (Hz) now and then and report them; `None` stops. Repeating the same ranges changes nothing.
    BandLook(Option<Vec<(f64, f64)>>),
    /// Where the listener is; surface positions need it.
    SetSite(Option<(f64, f64)>),
    /// Decode HD Radio on the tuned FM station: `Some(0)` is HD1, `Some(1)` HD2, `None` off.
    SetHd(Option<u32>),
    /// P25: only `hold` plays (None: any talkgroup), and nothing in `skip` does.
    P25Picks { hold: Option<u16>, skip: Vec<u16> },
    /// The Repeaters screen: watch these outputs at once and play the held one, else whoever talks
    /// first; `tuned` follows what plays. An empty list stops.
    RepeaterScan { channels: Vec<RepeaterChannel>, hold: Option<f64> },
    /// Crystal correction, librtlsdr's sign: positive means the crystal runs fast.
    SetPpm(i32),
    Stop,
}

/// The dongle's crystal error as last measured, in `Command::SetPpm`'s sign.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Crystal {
    pub ppm: f64,
    /// The known frequency it was measured on: an FM station or a P25 control channel.
    pub hz: f64,
}

pub struct Row {
    pub center_hz: f64,
    pub bins: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Place {
    /// "lat, lon"
    pub at: String,
    pub name: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct Status {
    pub device: String,
    pub simulated: bool,
    /// Demo mode: where its made-up data is set; the page shows that place instead of the saved location.
    pub place: Option<Place>,
    pub error: Option<String>,
    pub sample_rate: u32,
    pub center_hz: f64,
    pub tuned_hz: f64,
    pub mode: Mode,
    pub playing: bool,
    pub gains: Vec<i32>,
    /// Tuner bypassed, antenna sampled straight (below `DIRECT_BELOW_HZ`): no gain applies.
    pub direct: bool,
    pub floor_db: f32,
    /// Strongest bin inside the tuned channel, dB above the floor, lightly smoothed.
    pub channel_snr_db: f32,
    pub squelch_db: Option<f32>,
    /// False while the squelch is muting the audio.
    pub squelch_open: bool,
    /// Station data of the tuned FM station.
    pub rds: Option<crate::rds::Info>,
    /// Weather balloons heard recently, while sonde decoding is on.
    pub sondes: Vec<Sonde>,
    /// Frequencies the sonde decoders are listening to.
    pub decoding_hz: Vec<f64>,
    /// Aircraft heard recently, while ADS-B decoding is on.
    pub adsb: Option<crate::adsb::Info>,
    pub signals: Vec<Detected>,
    /// The tuned FM station shows HD Radio sidebands.
    pub hd_sidebands: bool,
    /// HD Radio decoding of the tuned station, while it is on.
    pub hd: Option<HdInfo>,
    /// The HD pictures, sent only when they change.
    pub hd_images: Option<Vec<HdImage>>,
    /// Trunked radio state, in P25 mode.
    pub p25: Option<crate::p25::Info>,
    /// Digital voice state, in DMR mode.
    pub dmr: Option<crate::dmr::Info>,
    /// The Repeaters screen's receiver, while it is on.
    pub repeaters: Option<crate::repscan::Info>,
    /// The whole band, while `Command::BandLook` is on.
    pub look: Option<crate::look::Info>,
    /// Aircraft messages, while ACARS decoding is on.
    pub acars: Option<crate::acars::Info>,
    pub meters: Option<crate::meters::Info>,
    /// Ships heard lately, while AIS decoding is on.
    pub ships: Option<crate::ais::Info>,
    /// Ham stations heard lately, while APRS decoding is on.
    pub aprs: Option<crate::aprs::Info>,
    /// FT8 messages, while FT8 decoding is on.
    pub ft8: Option<crate::ft8::Info>,
    /// CW read on the tuned frequency, while `SetCw(true)`.
    pub cw: Option<crate::cw::Info>,
    /// Correction applied now.
    pub ppm: i32,
    pub crystal: Option<Crystal>,
    /// A recording being played in place of the live sound.
    pub play: Option<crate::playback::Playing>,
}

pub struct Engine {
    tx: Sender<Command>,
    handle: Option<JoinHandle<()>>,
    /// See `remember`.
    told: Arc<Mutex<Vec<Command>>>,
}

/// Stands in between a dongle that died and the next one that opens.
struct Closed;

impl IqSource for Closed {
    fn name(&self) -> String {
        "No dongle".into()
    }
    fn sample_rate(&self) -> u32 {
        SAMPLE_RATE
    }
    fn set_center(&mut self, _hz: u32) -> Result<()> {
        Ok(())
    }
    fn set_gain(&mut self, _gain: Gain) -> Result<()> {
        Ok(())
    }
    fn set_ppm(&mut self, _ppm: i32) -> Result<()> {
        Ok(())
    }
    fn gains(&self) -> Vec<i32> {
        vec![]
    }
    fn read(&mut self, _buf: &mut [u8]) -> Result<usize> {
        bail!("no dongle answers; looking for it")
    }
}

impl Engine {
    /// Open the first dongle; the simulated receiver only when `SQUELCH_SIM` is set. With no dongle yet the engine
    /// keeps looking for one (a dongle plugged in a second after the app started was otherwise never used: 2026-11-27).
    pub fn open_source() -> (Box<dyn IqSource>, Option<String>) {
        if std::env::var_os("SQUELCH_SIM").is_some() {
            return (Box::new(SimSource::new(SAMPLE_RATE, demo_signals(), true)), None);
        }
        match RtlSdr::open(0, SAMPLE_RATE) {
            Ok(d) => (Box::new(d), None),
            Err(_) if DEMO_BY_ITSELF => (Box::new(SimSource::new(SAMPLE_RATE, demo_signals(), true)), None),
            Err(_) => (Box::new(Closed), None),
        }
    }

    pub fn start(
        source: Box<dyn IqSource>,
        simulated_because: Option<String>,
        on_row: impl Fn(Row) + Send + 'static,
        on_status: impl Fn(Status) + Send + 'static,
    ) -> Self {
        Self::start_with(None, move || (source, simulated_because), on_row, on_status)
    }

    /// `open` runs on the radio thread, so a slow dongle or an earlier engine still closing its files holds up nobody
    /// else. If the receiver fails on an internal error it is started again with `open_source` and what it was last told.
    pub fn start_with(
        sound: Option<Sound>,
        open: impl FnOnce() -> (Box<dyn IqSource>, Option<String>) + Send + 'static,
        on_row: impl Fn(Row) + Send + 'static,
        on_status: impl Fn(Status) + Send + 'static,
    ) -> Self {
        let (tx, rx) = channel();
        let told = Arc::new(Mutex::new(Vec::new()));
        let again = told.clone();
        let handle = std::thread::Builder::new()
            .name("radio".into())
            .spawn(move || {
                let mut open = Some(open);
                // a dongle plugged in while the demo ran
                let mut arrived: Option<Box<dyn IqSource>> = None;
                let mut fails = 0u32;
                loop {
                    let began = Instant::now();
                    let failed = catch_unwind(AssertUnwindSafe(|| {
                        let plugged = arrived.is_some();
                        let (src, why) = match (arrived.take(), open.take()) {
                            (Some(dongle), _) => (dongle, None),
                            (None, Some(open)) => open(),
                            (None, None) => Self::open_source(),
                        };
                        let first = if fails == 0 && !plugged { Vec::new() } else { locked(&again).clone() };
                        run(&sound, src, why, first, fails > 0, &rx, &on_row, &on_status)
                    }));
                    match failed {
                        Ok(None) => return,
                        Ok(dongle) => {
                            arrived = dongle;
                            fails = 0;
                            continue;
                        }
                        Err(_) => {}
                    }
                    fails = if began.elapsed() > STEADY { 1 } else { fails + 1 };
                    let wait = Duration::from_secs(1 << fails.min(5));
                    eprintln!("the receiver failed; starting it again in {} s", wait.as_secs());
                    let until = Instant::now() + wait;
                    // what is asked for meanwhile is in `told`
                    loop {
                        match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
                            Ok(Command::Stop) | Err(RecvTimeoutError::Disconnected) => return,
                            Ok(_) => {}
                            Err(RecvTimeoutError::Timeout) => break,
                        }
                    }
                }
            })
            .expect("spawn radio thread");
        Engine { tx, handle: Some(handle), told }
    }

    pub fn send(&self, cmd: Command) {
        remember(&mut locked(&self.told), &cmd);
        let _ = self.tx.send(cmd);
    }
}

/// A receiver that ran this long was working, so its next failure is a new one.
const STEADY: Duration = Duration::from_secs(60);
/// How long the page shows that the receiver was started again.
const TELL_RESTART: Duration = Duration::from_secs(30);

fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Keeps the last of each kind of command, in the order they came, to say again to a receiver that is started again.
/// One-time actions are left out: a recording cut off by a failure does not begin again by itself.
fn remember(told: &mut Vec<Command>, cmd: &Command) {
    if matches!(cmd, Command::Stop | Command::Record(_) | Command::Play(_) | Command::PlayPause(_) | Command::PlaySeek(_)) {
        return;
    }
    told.retain(|c| std::mem::discriminant(c) != std::mem::discriminant(cmd));
    told.push(cmd.clone());
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.tx.send(Command::Stop);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// Where the sound goes: a tap the caller gave, or this computer's speaker, opened again when its device goes away.
struct Output<'a> {
    tap: Option<&'a Sound>,
    speaker: Option<AudioOut>,
    tried: Instant,
    error: Option<String>,
}

/// Between tries to open a speaker.
const SPEAKER_RETRY: Duration = Duration::from_secs(5);

impl<'a> Output<'a> {
    fn new(tap: Option<&'a Sound>) -> Self {
        let mut o = Output { tap, speaker: None, tried: Instant::now(), error: None };
        o.open();
        o
    }

    fn open(&mut self) {
        if self.tap.is_some() {
            return;
        }
        self.tried = Instant::now();
        // the old one lets go of its device first
        self.speaker = None;
        (self.speaker, self.error) = match AudioOut::open() {
            Ok(a) => (Some(a), None),
            Err(e) => (None, Some(format!("no audio: {e}"))),
        };
    }

    fn check(&mut self) {
        if self.speaker.as_ref().is_none_or(AudioOut::lost) && self.tried.elapsed() > SPEAKER_RETRY {
            self.open();
        }
    }

    fn push(&self, samples: &[f32], volume: f32) {
        match (self.tap, &self.speaker) {
            (Some(t), _) => t.push(samples, volume),
            (None, Some(a)) => a.push(samples, volume),
            _ => {}
        }
    }

    fn clear(&self) {
        match (self.tap, &self.speaker) {
            (Some(t), _) => t.clear(),
            (None, Some(a)) => a.clear(),
            _ => {}
        }
    }
}

/// Hardware centre for aircraft broadcasts, off the replies by the same DC offset the page uses.
pub const ADSB_CENTER_HZ: f64 = 1_090_060_000.0;
/// Samples just after a retune are the tuner settling.
const SETTLE_SECS: f64 = 0.05;

#[derive(Clone, Copy, PartialEq, Debug)]
enum AirJob {
    Both,
    Planes,
    Messages,
    Settling,
}

/// One dongle, two aircraft jobs far apart: planes on 1090 MHz, messages around 130.5 MHz.
struct Turns {
    planes_s: f64,
    messages_s: f64,
    on_planes: bool,
    left: i64,
    settle: i64,
}

impl Turns {
    fn new(planes_s: f64, messages_s: f64, rate: u32) -> Self {
        Turns { planes_s, messages_s, on_planes: true, left: (planes_s * rate as f64) as i64, settle: (SETTLE_SECS * rate as f64) as i64 }
    }

    /// Count a block. Returns the new hardware centre when the turn ends.
    fn advance(&mut self, samples: i64, rate: u32) -> Option<f64> {
        self.left -= samples;
        self.settle -= samples;
        if self.left > 0 {
            return None;
        }
        self.on_planes = !self.on_planes;
        let secs = if self.on_planes { self.planes_s } else { self.messages_s };
        self.left = (secs * rate as f64) as i64;
        self.settle = (SETTLE_SECS * rate as f64) as i64;
        Some(if self.on_planes { ADSB_CENTER_HZ } else { crate::acars::CENTER_HZ })
    }

    fn job(&self) -> AirJob {
        match (self.settle > 0, self.on_planes) {
            (true, _) => AirJob::Settling,
            (false, true) => AirJob::Planes,
            (false, false) => AirJob::Messages,
        }
    }
}

/// A debug build with the demo shows it by itself when no dongle answers; any other build keeps looking for one.
const DEMO_BY_ITSELF: bool = cfg!(all(feature = "demo", debug_assertions));
/// How often such a demo looks for a dongle.
const DONGLE_LOOK: Duration = Duration::from_secs(2);
/// The same while another program holds the one that is plugged in: each try prints librtlsdr's complaint.
const DONGLE_HELD: Duration = Duration::from_secs(30);

/// `first` is carried out before anything from `rx`; `restarted` says an earlier run failed.
/// Returns a dongle that was plugged in while the demo ran, to start afresh with; `None` when told to stop.
fn run(
    sound: &Option<Sound>,
    mut src: Box<dyn IqSource>,
    simulated_because: Option<String>,
    first: Vec<Command>,
    restarted: bool,
    rx: &Receiver<Command>,
    on_row: impl Fn(Row),
    on_status: impl Fn(Status),
) -> Option<Box<dyn IqSource>> {
    let rate = src.sample_rate();
    let simulated = src.name() == "Simulated receiver";
    // the demo's tower and calls replace what the voice decoders make of the simulator's bare carriers
    let demo_on = cfg!(feature = "demo") && simulated;
    #[cfg(feature = "demo")]
    let demo = std::cell::RefCell::new(crate::demo::Demo::new());
    #[cfg(feature = "demo")]
    let on_status = |mut s: Status| {
        if simulated {
            demo.borrow_mut().fill(&mut s);
        }
        on_status(s)
    };
    let mut dongle_look_at = Instant::now() + DONGLE_LOOK;
    let mut device = match (&simulated_because, simulated) {
        (Some(why), _) => format!("Simulated receiver ({why})"),
        _ => src.name(),
    };
    let mut center = 101_100_000.0f64 + 300_000.0;
    let mut tuned = 101_100_000.0f64;
    let mut mode = Mode::Wfm;
    let mut playing = true;
    let mut volume = 0.7f32;
    let mut ppm = 0i32;
    let mut crystal: Option<Crystal> = None;
    let mut error: Option<String> = None;
    let mut gain: Option<Gain> = None;
    let _ = src.set_center(center as u32);

    let mut audio = Output::new(sound.as_ref());
    let mut first = first.into_iter();
    let began = Instant::now();
    // what the page is told is wrong
    let wrong = |error: &Option<String>, audio: &Output| {
        let again = || (restarted && began.elapsed() < TELL_RESTART).then(|| "the receiver failed and was started again".to_string());
        error.clone().or_else(again).or_else(|| audio.error.clone())
    };
    let mut demod = Demodulator::new(mode, rate);
    let mut mixer = Mixer::new(tuned - center, rate as f64);
    let mut spectrum = Spectrum::new(FFT_SIZE, rate, ROWS_PER_SEC);
    let mut raw = vec![0u8; READ_BYTES];
    let mut iq: Vec<C32> = Vec::new();
    let mut dc_remove = crate::dsp::DcRemove::default();

    let mut pcm: Vec<f32> = Vec::new();
    let mut rows: Vec<Vec<f32>> = Vec::new();
    let mut floor = Floor::new();
    let mut recent: Vec<Vec<f32>> = Vec::new();
    let mut signals: Vec<Detected> = Vec::new();
    let mut snr = 0.0f32;
    let mut squelch = Squelch::new();
    let mut squelch_db: Option<f32> = None;
    let mut scanner: Option<Scanner> = None;
    let mut acars: Option<Acars> = None;
    let mut meters: Option<Meters> = None;
    let mut ships: Option<crate::ais::Ais> = None;
    let mut aprs: Option<crate::aprs::Aprs> = None;
    let mut aprs_on = false;
    let mut shiplog: Option<crate::shiplog::Writer> = None;
    let mut ft8: Option<crate::ft8::Dials> = None;
    let mut cw: Option<crate::cw::Cw> = None;
    let mut adsb: Option<Adsb> = None;
    let mut turns: Option<Turns> = None;
    let mut look: Option<BandLook> = None;
    // kept across a decoder switching off; nothing from the simulator goes in it
    let mut airlog: Option<crate::airlog::Writer> = None;
    let mut air_lines: Vec<crate::airlog::Line> = Vec::new();
    let mut site: Option<(f64, f64)> = None;
    let mut hd_program: Option<u32> = None;
    let mut hd: Option<Hd> = None;
    let mut hd_sidebands = false;
    let hd_for = |program: Option<u32>, mode: Mode, center: f64, tuned: f64| -> Option<Hd> {
        program.filter(|_| mode == Mode::Wfm).map(|p| Hd::new(tuned - center, rate, p, true))
    };
    let p25_for = |mode: Mode, tuned: f64, ranges: Option<&[(f64, f64)]>, picks: &(Option<u16>, Vec<u16>)| {
        (mode == Mode::P25).then(|| {
            let mut p = P25::new(rate, tuned);
            if let Some(r) = ranges {
                p.set_ranges(r);
            }
            p.set_picks(picks.0, &picks.1);
            p
        })
    };
    let mut p25: Option<P25> = None;
    let dmr_for = |mode: Mode, tuned: f64| (mode == Mode::Dmr).then(|| Dmr::new(rate, tuned));
    let mut dmr: Option<Dmr> = None;
    let mut repscan: Option<RepeaterScan> = None;
    let mut p25_picks: (Option<u16>, Vec<u16>) = (None, Vec::new());
    let mut last_status = Instant::now() - Duration::from_secs(1);
    let mut recorder: Option<Recorder> = None;
    // stopped recordings whose file is still being written; dropping one at the end waits for it
    let mut ending: Vec<Recorder> = Vec::new();
    // a recording plays in place of the live sound: its audio per block, and the fraction of a sample carried over
    let mut player: Option<Player> = None;
    // one being read from the disk on its own thread, and what was asked of it meanwhile
    let mut opening: Option<Opening> = None;
    let mut play_buf: Vec<f32> = Vec::new();
    let mut play_frac = 0.0f64;
    let mut prof = Prof::new();

    loop {
        loop {
            match first.next().map_or_else(|| rx.try_recv(), Ok) {
                Ok(Command::Stop) | Err(TryRecvError::Disconnected) => return None,
                Ok(Command::Tune { center_hz, tuned_hz }) => {
                    // while the two aircraft jobs take turns, the turns say where the dongle sits
                    let center_hz = if turns.is_some() { center } else { center_hz };
                    // while a scanned repeater plays, what is tuned is the scan's to choose
                    let tuned_hz = if repscan.as_ref().is_some_and(|s| s.playing().is_some()) { tuned } else { tuned_hz };
                    // the view moves the dongle but not what is playing: only a new frequency restarts the audio
                    let center_moved = (center_hz - center).abs() > 1.0;
                    let tuned_moved = (tuned_hz - tuned).abs() > 1.0;
                    if tuned_moved {
                        if let Some(c) = &mut cw {
                            c.clear();
                        }
                    }
                    // the listener comes first: a look in progress gives the dongle straight back
                    if center_moved || tuned_moved {
                        if look.as_mut().is_some_and(BandLook::abort) && !center_moved {
                            if let Err(e) = src.set_center(center as u32) {
                                error = Some(e.to_string());
                            }
                        }
                    }
                    if center_moved {
                        // sampled straight, the capture's low edge cannot go under 0 Hz
                        center = if center_hz < DIRECT_BELOW_HZ as f64 { center_hz.max(rate as f64 / 2.0) } else { center_hz };
                        if let Err(e) = src.set_center(center as u32) {
                            error = Some(e.to_string());
                        }
                        recent.clear();
                        floor.retuned();
                    }
                    if center_moved || tuned_moved {
                        tuned = tuned_hz;
                        mixer.set(tuned - center, rate as f64);
                        if let Some(d) = &mut dmr {
                            d.set_tuned(tuned);
                        }
                    }
                    if !tuned_moved {
                        if let (true, Some(h)) = (center_moved, &mut hd) {
                            h.set_offset(tuned - center);
                        }
                    } else {
                        audio.clear();
                        snr = 0.0;
                        squelch.reset();
                        if let Some(r) = &mut demod.rds {
                            r.clear();
                        }
                        demod.offset_sum = 0.0;
                        demod.offset_n = 0;
                        // the page tunes the control channel a scan found, so the site stays
                        p25 = match p25.take() {
                            Some(mut p) if p.on_control(tuned) => {
                                p.set_tuned(tuned);
                                Some(p)
                            }
                            _ => p25_for(mode, tuned, look.as_ref().map(BandLook::ranges), &p25_picks),
                        };
                        hd = hd_for(hd_program, mode, center, tuned);
                        hd_sidebands = false;
                    }
                }
                Ok(Command::SetMode(m)) => {
                    mode = m;
                    demod = Demodulator::new(mode, rate);
                    p25 = p25_for(mode, tuned, look.as_ref().map(BandLook::ranges), &p25_picks);
                    dmr = dmr_for(mode, tuned);
                    hd = hd_for(hd_program, mode, center, tuned);
                }
                Ok(Command::SetGain(g)) => {
                    gain = Some(g);
                    if let Err(e) = src.set_gain(g) {
                        error = Some(e.to_string());
                    }
                    floor.retuned();
                }
                Ok(Command::SetSquelch(t)) => {
                    squelch_db = t;
                    squelch.set(t);
                }
                Ok(Command::SetSondes(on)) => {
                    if on != scanner.is_some() {
                        scanner = on.then(|| Scanner::new(rate, all_decoders));
                    }
                }
                Ok(Command::SetMeters(on)) => {
                    if on != meters.is_some() {
                        meters = on.then(|| Meters::new(rate));
                    }
                }
                Ok(Command::SetShips(on)) => {
                    // the ships stay while another band is open: names take minutes to come again
                    let now = crate::ais::now_ms();
                    match &mut ships {
                        Some(a) if on => a.resume(now),
                        Some(a) => a.pause(now),
                        None if on => {
                            let mut a = crate::ais::Ais::new(rate);
                            a.keep_nmea(!simulated);
                            if let Some(d) = crate::shiplog::dir().filter(|_| !simulated) {
                                a.read_known(crate::shiplog::read_known(d, now));
                            }
                            ships = Some(a);
                        }
                        None => {}
                    }
                }
                Ok(Command::SetAprs(on)) => {
                    // the stations stay while another band is open: many send only every half hour
                    aprs_on = on;
                    if on {
                        aprs.get_or_insert_with(|| crate::aprs::Aprs::new(rate));
                    }
                }
                Ok(Command::SetShipsTape(on)) => {
                    if let Some(a) = ships.as_mut().filter(|a| a.listening()) {
                        a.set_tape(on.then(|| crate::shiplog::dir().unwrap_or_else(std::env::temp_dir)).as_deref());
                    }
                }
                Ok(Command::SetAcars(on)) => {
                    if on != acars.is_some() {
                        acars = on.then(|| Acars::new(rate));
                    }
                }
                Ok(Command::SetCw(on)) => {
                    if on != cw.is_some() {
                        cw = on.then(crate::cw::Cw::new);
                    }
                }
                Ok(Command::Ft8Dials(dials)) => {
                    #[cfg(feature = "demo")]
                    demo.borrow_mut().dials(&dials);
                    if dials.is_empty() {
                        ft8 = None;
                    } else {
                        ft8.get_or_insert_with(|| crate::ft8::Dials::new(rate)).set(&dials);
                    }
                }
                Ok(Command::SetAdsb(on)) => {
                    if on != adsb.is_some() {
                        adsb = on.then(|| {
                            let mut a = Adsb::new(rate);
                            a.set_site(site);
                            a
                        });
                    }
                }
                Ok(Command::AirTurns(t)) => {
                    match (t, &mut turns) {
                        (None, _) => turns = None,
                        (Some((planes_s, messages_s)), Some(old)) => (old.planes_s, old.messages_s) = (planes_s, messages_s),
                        (Some((planes_s, messages_s)), None) => {
                            turns = Some(Turns::new(planes_s, messages_s, rate));
                            center = ADSB_CENTER_HZ;
                            if let Err(e) = src.set_center(center as u32) {
                                error = Some(e.to_string());
                            }
                            mixer.set(tuned - center, rate as f64);
                            recent.clear();
                        }
                    }
                }
                Ok(Command::BandLook(ranges)) => {
                    let ranges = ranges.and_then(crate::look::tidy);
                    if look.as_ref().map(BandLook::ranges) != ranges.as_deref() {
                        if look.as_mut().is_some_and(BandLook::abort) {
                            if let Err(e) = src.set_center(center as u32) {
                                error = Some(e.to_string());
                            }
                        }
                        look = ranges.map(|r| BandLook::new(r, rate, BELOW_FLOOR_DB, RANGE_DB));
                        if let Some(p) = &mut p25 {
                            p.set_ranges(look.as_ref().map(BandLook::ranges).unwrap_or(&[]));
                        }
                    }
                }
                Ok(Command::SetSite(s)) => {
                    site = s;
                    if let Some(a) = &mut adsb {
                        a.set_site(s);
                    }
                }
                Ok(Command::RepeaterScan { channels, hold }) => {
                    if channels.is_empty() {
                        repscan = None;
                    } else if let Some(s) = &mut repscan {
                        s.set(rate, &channels, hold);
                    } else {
                        repscan = Some(RepeaterScan::new(rate, &channels, hold));
                    }
                }
                Ok(Command::P25Picks { hold, skip }) => {
                    p25_picks = (hold, skip);
                    #[cfg(feature = "demo")]
                    demo.borrow_mut().picks(p25_picks.0, &p25_picks.1);
                    if let Some(c) = p25.as_mut().and_then(|p| p.set_picks(p25_picks.0, &p25_picks.1)) {
                        center = c;
                        if let Err(e) = src.set_center(center as u32) {
                            error = Some(e.to_string());
                        }
                        recent.clear();
                    }
                }
                Ok(Command::SetHd(p)) => {
                    match (&hd, p) {
                        (Some(h), Some(p)) => {
                            h.set_program(p);
                            h.set_play(true);
                        }
                        // the decoder costs about a fifth of a core, so it runs only while digital audio is asked for
                        _ => hd = hd_for(p, mode, center, tuned),
                    }
                    hd_program = p;
                }
                Ok(Command::SetPpm(p)) => {
                    if p != ppm {
                        ppm = p;
                        if let Err(e) = src.set_ppm(p) {
                            error = Some(e.to_string());
                        }
                        recent.clear();
                        demod.offset_sum = 0.0;
                        demod.offset_n = 0;
                        // its own measurement was against the old correction
                        if p25.is_some() {
                            p25 = p25_for(mode, tuned, look.as_ref().map(BandLook::ranges), &p25_picks);
                        }
                    }
                }
                Ok(Command::SetVolume(v)) => volume = v.clamp(0.0, 1.5),
                Ok(Command::Record(on)) => {
                    if let Some(mut r) = recorder.take() {
                        r.stop();
                        ending.push(r);
                    }
                    ending.retain(|r| !r.done());
                    if on {
                        recorder = Some(Recorder::start(crate::record::dir(), tuned, mode));
                    }
                }
                Ok(Command::Play(path)) => {
                    player = None;
                    opening = path.map(Opening::start);
                    play_frac = 0.0;
                    audio.clear();
                }
                Ok(Command::PlayPause(paused)) => {
                    if let Some(o) = &mut opening {
                        o.paused = paused;
                    }
                    if let Some(p) = &mut player {
                        p.paused = paused;
                    }
                    if paused {
                        audio.clear();
                    }
                }
                Ok(Command::PlaySeek(secs)) => {
                    if let Some(o) = &mut opening {
                        o.seek = Some(secs);
                    }
                    if let Some(p) = &mut player {
                        if let Err(e) = p.seek(secs) {
                            error = Some(format!("seeking: {e:#}"));
                        }
                        audio.clear();
                    }
                }
                Ok(Command::SetPlaying(p)) => {
                    playing = p;
                    if !p {
                        audio.clear();
                    }
                }
                Err(TryRecvError::Empty) => break,
            }
        }
        if let Some(done) = opening.as_ref().and_then(Opening::ready) {
            let o = opening.take().unwrap();
            match done.and_then(|p| o.apply(p)) {
                Ok(p) => player = Some(p),
                Err(e) => error = Some(format!("playing {}: {e:#}", o.path.display())),
            }
        }

        if DEMO_BY_ITSELF && simulated && std::env::var_os("SQUELCH_SIM").is_none() && Instant::now() > dongle_look_at {
            dongle_look_at = Instant::now() + if RtlSdr::device_count() > 0 { DONGLE_HELD } else { DONGLE_LOOK };
            // one that another program holds does not open, and the demo goes on
            if let Ok(d) = RtlSdr::open(0, SAMPLE_RATE) {
                return Some(Box::new(d));
            }
        }

        prof.lap("commands");
        let n = match src.read(&mut raw) {
            Ok(n) => n,
            Err(e) => {
                error = Some(e.to_string());
                if let Some(l) = &mut look {
                    l.abort();
                }
                send_status(&on_status, &device, simulated, &wrong(&error, &audio), rate, center, tuned, mode, playing, src.gains(), src.direct(), floor.db, 0.0, squelch_db, squelch.is_open(), &scanner, None, &adsb, &[], hd_sidebands, None, None, None, None, None, None, None, None, None, None, None, None, ppm, crystal, player.as_ref().map(Player::info));
                std::thread::sleep(Duration::from_millis(500));
                // a sleep or a replug kills the USB handle: close it and open the dongle again
                if !simulated {
                    src = Box::new(Closed);
                    if let Ok(d) = RtlSdr::open(0, SAMPLE_RATE) {
                        src = Box::new(d);
                        device = src.name();
                        let _ = src.set_ppm(ppm);
                        let _ = src.set_center(center as u32);
                        if let Some(g) = gain {
                            let _ = src.set_gain(g);
                        }
                        error = None;
                    }
                }
                continue;
            }
        };
        prof.lap("read");
        u8_to_iq(&raw[..n], &mut iq);
        // direct sampling bypasses the tuner path's DC blocking: the chip's spike would be the loudest thing in the band
        if src.direct() {
            dc_remove.apply(&mut iq);
        } else {
            dc_remove.reset();
        }
        prof.lap("convert");
        if let Some(h) = &hd {
            h.feed(&iq);
        }
        prof.lap("hd feed");

        rows.clear();
        spectrum.process(&iq, &mut rows);
        prof.lap("spectrum");
        // hopping: this block is another frequency, so it goes nowhere else
        if let Some(l) = look.as_mut().filter(|l| l.sweeping()) {
            let hop = l.sweep(&rows, iq.len() as i64);
            rows.clear();
            match hop {
                Hop::Stay => {}
                Hop::To(hz) => {
                    if let Err(e) = src.set_center(hz as u32) {
                        error = Some(e.to_string());
                    }
                }
                Hop::Home => {
                    if let Err(e) = src.set_center(center as u32) {
                        error = Some(e.to_string());
                    }
                    recent.clear();
                    floor.retuned();
                }
            }
            if last_status.elapsed() >= Duration::from_millis(200) {
                last_status = Instant::now();
                send_status(&on_status, &device, simulated, &wrong(&error, &audio), rate, center, tuned, mode, playing, src.gains(), src.direct(), floor.db, snr, squelch_db, squelch.is_open(), &scanner, None, &adsb, &signals, hd_sidebands, None, None, p25.as_ref().map(P25::info), dmr.as_ref().map(Dmr::info), repscan.as_ref().map(|r| r.info(center)), look.as_ref().map(BandLook::info), acars.as_ref().map(Acars::info), meters.as_ref().map(Meters::info), ships.as_ref().filter(|a| a.listening()).map(crate::ais::Ais::info), aprs.as_ref().filter(|_| aprs_on).map(crate::aprs::Aprs::info), ft8.as_ref().map(crate::ft8::Dials::info), cw.as_ref().map(crate::cw::Cw::info), ppm, crystal, player.as_ref().map(Player::info));
            }
            prof.report();
            continue;
        }
        #[cfg(feature = "demo")]
        if simulated {
            demo.borrow_mut().paint(&mut rows, center, rate as f64, floor.db);
        }
        for row in rows.drain(..) {
            let settled = floor.update(&row);
            let lo = floor.db - BELOW_FLOOR_DB;
            let bins = row.iter().map(|&db| (((db - lo) / RANGE_DB) * 255.0).clamp(0.0, 255.0) as u8).collect();
            on_row(Row { center_hz: center, bins });
            let peak = channel_peak(&row, center, tuned, mode, rate) - floor.db;
            if settled {
                // rise fast so the squelch opens on the first syllable, fall slower to ride out fades
                snr += (peak - snr) * if peak > snr { 0.6 } else { 0.25 };
                squelch.update(snr, 1.0 / ROWS_PER_SEC as f32);
            } else {
                // another band's noise against a floor still finding it would read as a signal
                snr = 0.0;
                squelch.reset();
            }
            recent.push(row);
        }
        prof.lap("rows");
        if recent.len() >= 6 {
            let n = recent[0].len();
            let mut avg = vec![0.0f32; n];
            for r in &recent {
                for (a, v) in avg.iter_mut().zip(r) {
                    *a += v / recent.len() as f32;
                }
            }
            signals = detect(&avg, floor.db, DETECT_DB, center, rate as f64, 3);
            if src.direct() {
                // what the blocker leaves of the spike is still no signal
                signals.retain(|d| (d.hz - center).abs() > DIRECT_DC_SKIP_HZ && !crate::detect::is_clock_spur(d));
            }
            if mode == Mode::Wfm {
                crate::hd::drop_sidebands(&mut signals);
                crate::hd::mark_sidebands(&mut signals, &avg, floor.db, center, rate as f64);
            }
            hd_sidebands = mode == Mode::Wfm && crate::hd::sidebands(&avg, floor.db, center, tuned, rate as f64);
            if let Some(sc) = &mut scanner {
                sc.retarget(center, &signals);
            }
            recent.clear();
        }
        prof.lap("detect");

        if let Some(sc) = &mut scanner {
            sc.process(&iq);
        }
        prof.lap("sondes");

        let job = match &mut turns {
            None => AirJob::Both,
            Some(t) => {
                if let Some(c) = t.advance(iq.len() as i64, rate) {
                    center = c;
                    if let Err(e) = src.set_center(center as u32) {
                        error = Some(e.to_string());
                    }
                    mixer.set(tuned - center, rate as f64);
                    recent.clear();
                }
                t.job()
            }
        };
        if let (Some(a), AirJob::Both | AirJob::Messages) = (&mut acars, job) {
            a.process(&iq, center);
        }
        prof.lap("acars");
        if let Some(m) = &mut meters {
            m.process(&iq, |_, _, _, _| {});
        }
        prof.lap("meters");
        if let Some(a) = ships.as_mut().filter(|a| a.listening()) {
            a.process(&iq, center);
            if !simulated {
                let now = crate::ais::now_ms();
                let log = shiplog.get_or_insert_with(|| crate::shiplog::Writer::start(crate::shiplog::dir().unwrap_or_else(std::env::temp_dir)));
                for s in a.take_fresh() {
                    log.offer(now, s);
                }
                log.nmea(now, a.take_nmea());
            }
        }
        prof.lap("ships");
        if let Some(a) = aprs.as_mut().filter(|_| aprs_on) {
            a.process(&iq, center);
        }
        prof.lap("aprs");
        if let Some(f) = &mut ft8 {
            f.process(&iq, center);
        }
        prof.lap("ft8");
        if let Some(a) = &mut adsb {
            if matches!(job, AirJob::Both | AirJob::Planes) {
                a.process(&iq);
            } else {
                a.skip(iq.len());
            }
        }
        prof.lap("adsb");
        if !simulated && (acars.is_some() || adsb.is_some()) {
            let now = crate::airlog::now_ms();
            if let Some(a) = &mut adsb {
                a.drain_log(now, &mut air_lines);
            }
            if let Some(a) = &mut acars {
                air_lines.extend(a.take_fresh().into_iter().map(crate::airlog::Line::Message));
            }
            if !air_lines.is_empty() {
                let log = airlog.get_or_insert_with(|| crate::airlog::Writer::start(crate::airlog::dir().unwrap_or_else(std::env::temp_dir)));
                for l in air_lines.drain(..) {
                    log.send(l);
                }
            }
        }

        if demo_on && (repscan.is_some() || p25.is_some() || dmr.is_some()) {
            pcm.clear();
        } else if let Some(scan) = &mut repscan {
            let play = scan.process(&iq, center, &signals, squelch_db);
            let hz = match play {
                Play::Dmr(hz) | Play::Fm(hz) => Some(hz),
                Play::Quiet => None,
            };
            if let Some(hz) = hz.filter(|hz| (tuned - hz).abs() > 1.0) {
                tuned = hz;
                mixer.set(tuned - center, rate as f64);
                squelch.reset();
                snr = 0.0;
                audio.clear();
            }
            match play {
                Play::Dmr(hz) => scan.take_pcm(hz, &mut pcm),
                Play::Fm(_) => {
                    demod.process_mixed(&iq, &mut mixer, &mut pcm);
                    squelch.apply(&mut pcm);
                }
                Play::Quiet => pcm.clear(),
            }
            prof.lap("repeaters");
        } else if let Some(p) = &mut p25 {
            // the receiver opens and closes on calls itself, so the squelch stays out of it
            if let Some(c) = p.process(&iq, center, &signals, &mut pcm) {
                center = c;
                if let Err(e) = src.set_center(center as u32) {
                    error = Some(e.to_string());
                }
                recent.clear();
            }
            prof.lap("p25");
        } else if let Some(d) = &mut dmr {
            // calls open and close the sound themselves
            d.process(&iq, center, &mut pcm);
            prof.lap("dmr");
        } else {
            demod.process_mixed(&iq, &mut mixer, &mut pcm);
            prof.lap("demod");
            // CW is read before the squelch: a weak signal is still keyed
            if let (Some(c), Mode::Usb | Mode::Lsb) = (&mut cw, mode) {
                c.push(&pcm);
                prof.lap("cw");
            }
            // a strong station on the FM grid shows how far off the crystal is: its carrier is the discriminator's mean
            let on_grid = mode == Mode::Wfm && ((tuned / FM_GRID_HZ).round() * FM_GRID_HZ - tuned).abs() < 1.0;
            if !on_grid || snr < MEASURE_SNR_DB {
                demod.offset_sum = 0.0;
                demod.offset_n = 0;
            } else if demod.offset_n as f64 >= 240_000.0 * MEASURE_SECS {
                let off_ppm = demod.offset_sum / demod.offset_n as f64 / tuned * 1e6;
                crystal = Some(Crystal { ppm: ppm as f64 - off_ppm, hz: tuned });
                demod.offset_sum = 0.0;
                demod.offset_n = 0;
            }
            if let Some(h) = &hd {
                h.fill(&mut pcm);
            }
            squelch.apply(&mut pcm);
            // the view took the dongle out of reach; what the mixer finds there is another frequency's alias
            if (tuned - center).abs() > rate as f64 / 2.0 {
                pcm.clear();
            }
            prof.lap("hd fill");
        }
        #[cfg(feature = "demo")]
        if simulated && demo.borrow().silent(tuned, rate as f64) {
            pcm.clear();
        }
        // a recording playing takes the live sound's place at the speaker; paused or ended it keeps its
        // place and the live sound comes back. The recorder always gets the live sound.
        let rolling = player.as_ref().is_some_and(|p| !p.paused && !p.done);
        if let (true, Some(p)) = (rolling, &mut player) {
            play_buf.clear();
            let want = iq.len() as f64 * AUDIO_RATE as f64 / rate as f64 + play_frac;
            let n = want.floor() as usize;
            play_frac = want - n as f64;
            p.fill(&mut play_buf, n);
            audio.push(&play_buf, volume);
        } else if playing {
            audio.push(&pcm, volume);
        }
        if let Some(r) = &recorder {
            r.push(&pcm);
        }
        prof.lap("audio");
        if let Some(l) = &mut look {
            // a call in progress, or a plain channel someone is listening to, holds a look off
            let busy = match &p25 {
                Some(p) => !demo_on && (p.in_call() || p.scanning()),
                None => squelch.is_open(),
            };
            if let Some(hz) = l.tick(iq.len() as i64, busy) {
                if let Err(e) = src.set_center(hz as u32) {
                    error = Some(e.to_string());
                }
            }
        }

        if last_status.elapsed() >= Duration::from_millis(200) {
            last_status = Instant::now();
            audio.check();
            let p25_info = p25.as_ref().map(P25::info);
            // P25's ppm is where the control channel was heard against where it says it is, so already this sign's residual
            if let Some(i) = &p25_info {
                if let (Some(p), Some(hz)) = (i.ppm, i.control_hz) {
                    crystal = Some(Crystal { ppm: ppm as f64 - p, hz });
                }
            }
            send_status(&on_status, &device, simulated, &wrong(&error, &audio), rate, center, tuned, mode, playing, src.gains(), src.direct(), floor.db, snr, squelch_db, squelch.is_open(), &scanner, demod.rds.as_ref().map(|r| r.info().clone()), &adsb, &signals, hd_sidebands, hd.as_ref().map(Hd::info), hd.as_mut().and_then(Hd::new_images), p25_info, dmr.as_ref().map(Dmr::info), repscan.as_ref().map(|r| r.info(center)), look.as_ref().map(BandLook::info), acars.as_ref().map(Acars::info), meters.as_ref().map(Meters::info), ships.as_ref().filter(|a| a.listening()).map(crate::ais::Ais::info), aprs.as_ref().filter(|_| aprs_on).map(crate::aprs::Aprs::info), ft8.as_ref().map(crate::ft8::Dials::info), cw.as_ref().map(crate::cw::Cw::info), ppm, crystal, player.as_ref().map(Player::info));
        }
        prof.lap("status");
        prof.report();
    }
}

/// A recording being read from the disk away from the radio thread.
struct Opening {
    path: std::path::PathBuf,
    rx: Receiver<anyhow::Result<Player>>,
    paused: bool,
    seek: Option<f64>,
}

impl Opening {
    fn start(path: std::path::PathBuf) -> Self {
        let (tx, rx) = channel();
        let at = path.clone();
        // if no thread can start, `ready` sees the closed channel
        let _ = std::thread::Builder::new().name("open recording".into()).spawn(move || tx.send(Player::open(&at)));
        Opening { path, rx, paused: false, seek: None }
    }

    /// The outcome, once there is one.
    fn ready(&self) -> Option<anyhow::Result<Player>> {
        match self.rx.try_recv() {
            Ok(r) => Some(r),
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => Some(Err(anyhow::anyhow!("the file could not be read"))),
        }
    }

    fn apply(&self, mut p: Player) -> anyhow::Result<Player> {
        p.paused = self.paused;
        if let Some(secs) = self.seek {
            p.seek(secs)?;
        }
        Ok(p)
    }
}

/// Where the radio thread's time goes, printed to stderr every `PROF_EVERY` when `SQUELCH_PROFILE` is set.
/// Each lap charges the time since the previous one to a stage; the rest of a period is time the thread waited.
struct Prof {
    on: bool,
    last: Instant,
    since: Instant,
    stages: Vec<(&'static str, Duration)>,
}

const PROF_EVERY: Duration = Duration::from_secs(5);

impl Prof {
    fn new() -> Self {
        let now = Instant::now();
        Prof { on: std::env::var_os("SQUELCH_PROFILE").is_some(), last: now, since: now, stages: Vec::new() }
    }

    fn lap(&mut self, stage: &'static str) {
        if !self.on {
            return;
        }
        let now = Instant::now();
        match self.stages.iter_mut().find(|(s, _)| *s == stage) {
            Some((_, d)) => *d += now - self.last,
            None => self.stages.push((stage, now - self.last)),
        }
        self.last = now;
    }

    fn report(&mut self) {
        if !self.on || self.since.elapsed() < PROF_EVERY {
            return;
        }
        let wall = self.since.elapsed().as_secs_f64();
        let busy: f64 = self.stages.iter().map(|(_, d)| d.as_secs_f64()).sum();
        let mut line = format!("radio thread {:>5.1}% busy:", busy / wall * 100.0);
        self.stages.sort_by(|a, b| b.1.cmp(&a.1));
        for (s, d) in &self.stages {
            let pct = d.as_secs_f64() / wall * 100.0;
            if pct >= 0.05 {
                line += &format!("  {s} {pct:.1}%");
            }
        }
        eprintln!("{line}");
        self.stages.clear();
        self.since = Instant::now();
    }
}

/// Strongest bin (dBFS) inside the channel around `tuned`.
fn channel_peak(row: &[f32], center: f64, tuned: f64, mode: Mode, rate: u32) -> f32 {
    let n = row.len();
    let bin_hz = rate as f64 / n as f64;
    let half = (mode.bandwidth() as f64 / 2.0).max(bin_hz);
    let start = center - rate as f64 / 2.0;
    let lo = ((tuned - half - start) / bin_hz).floor().max(0.0) as usize;
    let hi = (((tuned + half - start) / bin_hz).ceil().max(0.0) as usize).min(n - 1);
    if lo > hi {
        return f32::MIN;
    }
    row[lo..=hi].iter().cloned().fold(f32::MIN, f32::max)
}

#[allow(clippy::too_many_arguments)]
fn send_status(
    on_status: &impl Fn(Status),
    device: &str,
    simulated: bool,
    error: &Option<String>,
    rate: u32,
    center: f64,
    tuned: f64,
    mode: Mode,
    playing: bool,
    gains: Vec<i32>,
    direct: bool,
    floor: f32,
    snr: f32,
    squelch_db: Option<f32>,
    squelch_open: bool,
    scanner: &Option<Scanner>,
    rds: Option<crate::rds::Info>,
    adsb: &Option<Adsb>,
    signals: &[Detected],
    hd_sidebands: bool,
    hd: Option<HdInfo>,
    hd_images: Option<Vec<HdImage>>,
    p25: Option<crate::p25::Info>,
    dmr: Option<crate::dmr::Info>,
    repeaters: Option<crate::repscan::Info>,
    look: Option<crate::look::Info>,
    acars: Option<crate::acars::Info>,
    meters: Option<crate::meters::Info>,
    ships: Option<crate::ais::Info>,
    aprs: Option<crate::aprs::Info>,
    ft8: Option<crate::ft8::Info>,
    cw: Option<crate::cw::Info>,
    ppm: i32,
    crystal: Option<Crystal>,
    play: Option<crate::playback::Playing>,
) {
    on_status(Status {
        device: device.to_string(),
        simulated,
        place: None,
        error: error.clone(),
        sample_rate: rate,
        center_hz: center,
        tuned_hz: tuned,
        mode,
        playing,
        gains,
        direct,
        floor_db: floor,
        channel_snr_db: snr,
        squelch_db,
        squelch_open,
        rds: rds.filter(|i| *i != crate::rds::Info::default()),
        sondes: scanner.as_ref().map(|s| s.sondes()).unwrap_or_default(),
        decoding_hz: scanner.as_ref().map(|s| s.channels()).unwrap_or_default(),
        adsb: adsb.as_ref().map(Adsb::info),
        signals: signals.to_vec(),
        hd_sidebands,
        hd,
        hd_images,
        p25,
        dmr,
        repeaters,
        look,
        acars,
        meters,
        ships,
        aprs,
        ft8,
        cw,
        ppm,
        crystal,
        play,
    });
}

/// What the simulated receiver transmits when no dongle is plugged in.
pub fn demo_signals() -> Vec<SimSignal> {
    let fm = |mhz: f64, amp: f32| SimSignal { hz: mhz * 1e6, amp, fm_dev: 60_000.0, am_depth: 0.0, tone_hz: 440.0, symbols: None };
    use crate::meters::{sim_signal, Kind, Read};
    let meter = |mhz: f64, amp: f32, number: u32, kind: Kind, reading: u32, plus: bool, secs: f64| sim_signal(mhz * 1e6, amp, Read { number, kind, reading, plus }, secs);
    let (own, others) = crate::ais::sim_ships();
    let ais_own = crate::ais::sim_signal(crate::ais::CHANNELS_HZ[0], 0.3, &[own], 120.0);
    let ais_others = crate::ais::sim_signal(crate::ais::CHANNELS_HZ[1], 0.04, &others, 120.0);
    let nfm = |mhz: f64, amp: f32, tone: f64| SimSignal { hz: mhz * 1e6, amp, fm_dev: 3_000.0, am_depth: 0.0, tone_hz: tone, symbols: None };
    vec![
        fm(100.3, 0.25),
        fm(100.7, 0.08),
        fm(101.1, 0.35),
        fm(101.9, 0.15),
        fm(102.3, 0.1),
        nfm(146.52, 0.2, 600.0),
        nfm(146.94, 0.3, 800.0),
        nfm(162.55, 0.3, 1_000.0),
        SimSignal { hz: 119.1e6, amp: 0.2, fm_dev: 0.0, am_depth: 0.7, tone_hz: 700.0, symbols: None },
        // below the tuner: an AM station, a shortwave broadcaster and a 20 m voice (a tone 1 kHz up, USB);
        // the stations' 3 kHz tones make them as wide as speech, so the page tells them from a bare spur
        SimSignal { hz: 0.85e6, amp: 0.3, fm_dev: 0.0, am_depth: 0.7, tone_hz: 3_000.0, symbols: None },
        SimSignal { hz: 9.58e6, amp: 0.15, fm_dev: 0.0, am_depth: 0.7, tone_hz: 3_000.0, symbols: None },
        SimSignal { hz: 14.201e6, amp: 0.2, fm_dev: 0.0, am_depth: 0.0, tone_hz: 0.0, symbols: None },
        // EMS: both bands, for the whole-band strip
        nfm(770.26875, 0.2, 600.0),
        nfm(773.05625, 0.1, 500.0),
        nfm(853.9375, 0.2, 800.0),
        nfm(860.2125, 0.15, 900.0),
        nfm(866.5875, 0.1, 700.0),
        // a weather balloon, so the decoders have something to find
        SimSignal { hz: 403.3e6, amp: 0.3, fm_dev: 3_000.0, am_depth: 0.0, tone_hz: crate::sonde::dfm::BAUD as f64, symbols: Some(crate::sonde::dfm::simulate(23_038_743, 32.85, -117.12, 10_000.0).into()) },
        // utility meters on 915 MHz, each with its own pace; the numbers are made up
        meter(912.05, 0.12, 55_501_234, Kind::Gas, 4_812, true, 7.0),
        meter(912.31, 0.10, 55_507_718, Kind::Gas, 11_960, true, 11.0),
        meter(912.94, 0.08, 55_502_246, Kind::Electric, 38_104, false, 9.0),
        meter(913.22, 0.06, 55_509_031, Kind::Water, 733, true, 17.0),
        meter(913.48, 0.05, 55_506_675, Kind::Unknown, 52_290, true, 23.0),
        meter(911.72, 0.04, 55_504_419, Kind::Gas, 2_948, false, 13.0),
        // ships off San Diego: the one you are on loud on channel A, the rest in turn on B; they move for two
        // minutes, then start over
        ais_own,
        ais_others,
        crate::aprs::sim_signal(0.2),
    ]
    .into_iter()
    // a replay of ships heard for real stands alone
    .filter(|s| std::env::var_os("SQUELCH_SHIPS_REPLAY").is_none() || !crate::ais::CHANNELS_HZ.contains(&s.hz))
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// Fails once, on its third block, as a bug in a decoder would.
    struct Failing(SimSource, u32);

    impl IqSource for Failing {
        fn name(&self) -> String {
            self.0.name()
        }
        fn sample_rate(&self) -> u32 {
            self.0.sample_rate()
        }
        fn set_center(&mut self, hz: u32) -> Result<()> {
            self.0.set_center(hz)
        }
        fn set_gain(&mut self, gain: Gain) -> Result<()> {
            self.0.set_gain(gain)
        }
        fn set_ppm(&mut self, ppm: i32) -> Result<()> {
            self.0.set_ppm(ppm)
        }
        fn gains(&self) -> Vec<i32> {
            vec![]
        }
        fn read(&mut self, buf: &mut [u8]) -> Result<usize> {
            self.1 += 1;
            assert!(self.1 < 30, "a decoder's bug");
            self.0.read(buf)
        }
    }

    #[test]
    fn a_receiver_that_fails_starts_again_with_what_it_was_told() {
        // the second source comes from `open_source`; no test may open a real dongle
        std::env::set_var("SQUELCH_SIM", "1");
        let seen = Arc::new(Mutex::new(Vec::<Status>::new()));
        let log = seen.clone();
        let source = Box::new(Failing(SimSource::new(SAMPLE_RATE, vec![], true), 0));
        let engine = Engine::start(source, None, |_| {}, move |s| log.lock().unwrap().push(s));
        engine.send(Command::SetMode(Mode::Nfm));
        engine.send(Command::Tune { center_hz: 162.5e6, tuned_hz: 162.55e6 });
        engine.send(Command::Record(false));
        let until = Instant::now() + Duration::from_secs(20);
        let back = loop {
            std::thread::sleep(Duration::from_millis(50));
            let found = seen.lock().unwrap().iter().find(|s| s.error.as_deref().is_some_and(|e| e.contains("started again"))).cloned();
            if let Some(s) = found {
                break s;
            }
            assert!(Instant::now() < until, "it did not come back");
        };
        assert_eq!((back.mode, back.tuned_hz, back.center_hz), (Mode::Nfm, 162.55e6, 162.5e6));
    }

    #[test]
    fn the_last_of_each_command_is_remembered_and_actions_are_not() {
        let mut told = Vec::new();
        for c in [Command::SetVolume(0.1), Command::SetMode(Mode::Am), Command::Record(true), Command::SetVolume(0.2)] {
            remember(&mut told, &c);
        }
        assert!(matches!(told[..], [Command::SetMode(Mode::Am), Command::SetVolume(v)] if v == 0.2), "{told:?}");
    }

    #[test]
    #[cfg_attr(feature = "demo", ignore = "the demo's tower stands in for the search")]
    fn a_p25_band_with_no_control_channel_in_the_capture_is_scanned_hop_by_hop() {
        let signals = vec![SimSignal { hz: 853.9375e6, amp: 0.2, fm_dev: 3_000.0, am_depth: 0.0, tone_hz: 440.0, symbols: None }];
        let source = Box::new(SimSource::new(SAMPLE_RATE, signals, true));
        let seen = Arc::new(Mutex::new(Vec::<(f64, Option<crate::p25::Info>)>::new()));
        let log = seen.clone();
        let engine = Engine::start(source, None, |_| {}, move |s| log.lock().unwrap().push((s.center_hz, s.p25)));
        engine.send(Command::Tune { center_hz: 771e6, tuned_hz: 771e6 });
        engine.send(Command::SetMode(Mode::P25));
        engine.send(Command::BandLook(Some(vec![(769e6, 775e6), (851e6, 869e6)])));
        let until = Instant::now() + Duration::from_secs(25);
        let centres = loop {
            std::thread::sleep(Duration::from_millis(100));
            let mut centres: Vec<f64> = seen.lock().unwrap().iter().filter(|(_, p)| p.as_ref().is_some_and(|p| p.scan.is_some())).map(|(c, _)| *c).collect();
            centres.dedup();
            let tried = seen.lock().unwrap().iter().any(|(_, p)| p.as_ref().is_some_and(|p| p.scan.is_some() && !p.tried.is_empty()));
            if (centres.len() >= 3 && tried) || Instant::now() > until {
                break centres;
            }
        };
        assert!(centres.len() >= 3, "scan hops seen: {centres:?}");
        assert!(centres.iter().all(|c| (769e6..=869e6).contains(c)), "{centres:?}");
        let log = seen.lock().unwrap();
        let scans: Vec<_> = log.iter().filter_map(|(_, p)| p.as_ref().and_then(|p| p.scan.clone())).collect();
        assert!(scans.iter().all(|s| s.hops == 14), "{:?}", scans.last());
        assert!(log.iter().any(|(_, p)| p.as_ref().is_some_and(|p| p.scan.is_some() && p.tried.iter().any(|t| (t - 853.9375e6).abs() < 5_000.0))), "the simulator's carrier at 853.9375 gets tried on its hop");
    }

    #[test]
    fn a_band_look_reports_both_ranges_and_returns_to_the_channel() {
        let signals = vec![SimSignal { hz: 853.9375e6, amp: 0.2, fm_dev: 3_000.0, am_depth: 0.0, tone_hz: 440.0, symbols: None }];
        let source = Box::new(SimSource::new(SAMPLE_RATE, signals, true));
        let seen = Arc::new(Mutex::new(Vec::<(f64, Option<crate::look::Info>)>::new()));
        let log = seen.clone();
        let engine = Engine::start(source, None, |_| {}, move |s| log.lock().unwrap().push((s.center_hz, s.look)));
        engine.send(Command::Tune { center_hz: 771e6, tuned_hz: 771e6 });
        engine.send(Command::SetSquelch(Some(100.0)));
        engine.send(Command::BandLook(Some(vec![(769e6, 775e6), (851e6, 869e6)])));
        let until = Instant::now() + Duration::from_secs(20);
        let line = loop {
            std::thread::sleep(Duration::from_millis(50));
            let got = seen.lock().unwrap().iter().find_map(|(_, l)| l.as_ref().and_then(|l| l.line.clone()));
            if let Some(l) = got {
                break l;
            }
            assert!(Instant::now() < until, "no line");
        };
        std::thread::sleep(Duration::from_millis(300));
        let p = &line.parts[1];
        let strongest = (0..p.cells.len()).max_by_key(|&i| p.cells[i]).unwrap();
        assert!(strongest.abs_diff(((853.9375e6 - 851e6) / crate::look::CELL_HZ) as usize) <= 2, "cell {strongest}");
        assert!(seen.lock().unwrap().iter().any(|(_, l)| l.as_ref().is_some_and(|l| l.looking)));
        // the page is never told the dongle moved
        assert!(seen.lock().unwrap().iter().skip(2).all(|(c, _)| *c == 771e6));
        engine.send(Command::BandLook(None));
    }

    #[test]
    fn air_turns_alternate_and_own_the_dongle() {
        let source = Box::new(SimSource::new(SAMPLE_RATE, demo_signals(), true));
        let centers = Arc::new(Mutex::new(Vec::<f64>::new()));
        let log = centers.clone();
        let engine = Engine::start(source, None, |_| {}, move |s| log.lock().unwrap().push(s.center_hz));
        engine.send(Command::SetAdsb(true));
        engine.send(Command::SetAcars(true));
        engine.send(Command::AirTurns(Some((0.4, 0.4))));
        std::thread::sleep(Duration::from_millis(300));
        engine.send(Command::Tune { center_hz: 100e6, tuned_hz: 100e6 });
        std::thread::sleep(Duration::from_millis(2500));
        {
            let seen = centers.lock().unwrap();
            assert!(!seen.contains(&100e6), "a tune moved the dongle during turns");
            assert!(seen.contains(&ADSB_CENTER_HZ), "never on planes: {seen:?}");
            assert!(seen.contains(&crate::acars::CENTER_HZ), "never on messages: {seen:?}");
        }
        engine.send(Command::AirTurns(None));
        engine.send(Command::Tune { center_hz: 100e6, tuned_hz: 100e6 });
        std::thread::sleep(Duration::from_millis(1500));
        assert_eq!(centers.lock().unwrap().last(), Some(&100e6));
    }

    #[test]
    fn turns_rest_after_each_retune() {
        let rate = 1000;
        let mut t = Turns::new(1.0, 2.0, rate);
        assert_eq!(t.job(), AirJob::Settling);
        assert_eq!(t.advance(100, rate), None);
        assert_eq!(t.job(), AirJob::Planes);
        assert_eq!(t.advance(900, rate), Some(crate::acars::CENTER_HZ));
        assert_eq!(t.job(), AirJob::Settling);
        assert_eq!(t.advance(1999, rate), None);
        assert_eq!(t.job(), AirJob::Messages);
        assert_eq!(t.advance(1, rate), Some(ADSB_CENTER_HZ));
    }

    /// Mean channel level over `secs` of status, while `drag` runs between statuses.
    fn level(engine: &Engine, seen: &Arc<Mutex<Vec<f32>>>, secs: f64, drag: Option<Command>) -> f32 {
        seen.lock().unwrap().clear();
        let end = Instant::now() + Duration::from_secs_f64(secs);
        while Instant::now() < end {
            if let Some(Command::Tune { center_hz, tuned_hz }) = drag {
                engine.send(Command::Tune { center_hz, tuned_hz });
            }
            std::thread::sleep(Duration::from_millis(16));
        }
        let got = seen.lock().unwrap();
        got.iter().sum::<f32>() / got.len().max(1) as f32
    }

    /// Dragging the waterfall sends the same tune every frame; that must not touch what is playing.
    #[test]
    fn below_the_tuner_the_capture_stays_above_zero_hz() {
        let centers = Arc::new(Mutex::new(Vec::<f64>::new()));
        let log = centers.clone();
        let source = Box::new(SimSource::new(SAMPLE_RATE, demo_signals(), true));
        let engine = Engine::start(source, None, |_| {}, move |s| log.lock().unwrap().push(s.center_hz));
        engine.send(Command::SetPlaying(false));
        engine.send(Command::Tune { center_hz: 0.6e6, tuned_hz: 0.6e6 });
        std::thread::sleep(Duration::from_millis(600));
        let seen = centers.lock().unwrap();
        assert!(seen.contains(&(SAMPLE_RATE as f64 / 2.0)), "the centre should stop at half the rate: {seen:?}");
        assert!(!seen.contains(&0.6e6), "the capture reached under 0 Hz");
    }

    #[test]
    fn repeating_a_tune_leaves_the_channel_alone() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        let source = Box::new(SimSource::new(SAMPLE_RATE, demo_signals(), true));
        let engine = Engine::start(source, None, |_| {}, move |s| log.lock().unwrap().push(s.channel_snr_db));
        engine.send(Command::SetVolume(0.0));
        engine.send(Command::SetPlaying(false));
        std::thread::sleep(Duration::from_secs(1));
        let still = level(&engine, &seen, 1.5, None);
        assert!(still > 10.0, "the simulated station should be strong, got {still} dB");
        let dragging = level(&engine, &seen, 1.5, Some(Command::Tune { center_hz: 101_400_000.0, tuned_hz: 101_100_000.0 }));
        assert!(dragging > still * 0.8, "{dragging} dB while dragging, {still} dB still");
    }
}
