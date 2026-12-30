//! AIS: ships saying who and where they are, 9600 baud GMSK on 161.975 MHz (channel A) and 162.025 MHz (B).
//!
//! Both channels are demodulated whenever they are in the capture. Each message updates one ship in a table keyed
//! by MMSI (the ship's radio identity); positions come every few seconds, names and sizes every few minutes, so
//! the table, not the latest messages, is what the page is sent.

pub mod msg;
pub mod nmea;
pub mod phy;
pub mod tape;

use crate::dsp::C32;
use msg::Update;
use phy::{Channel, Frame};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::mpsc::Receiver;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

pub const CHANNELS_HZ: [f64; 2] = [161_975_000.0, 162_025_000.0];
/// Where the screen parks the capture: both channels in, and far from the DC spike.
pub const CENTER_HZ: f64 = 161_800_000.0;
/// Channels this far from the capture centre are in the dongle's filter roll-off.
const EDGE: f64 = 0.45;
/// A ship not heard for this long is dropped.
const FORGET_MS: u64 = 20 * 60 * 1000;
/// Powers kept per ship, for its mean.
const POWERS: usize = 12;

/// One ship, everything it has said so far.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Ship {
    pub mmsi: u32,
    pub name: Option<String>,
    pub callsign: Option<String>,
    pub ship_type: Option<u8>,
    pub length_m: Option<u16>,
    pub beam_m: Option<u16>,
    pub destination: Option<String>,
    /// When it says it arrives there: month, day, hour and minute, UTC.
    pub eta: Option<[u8; 4]>,
    pub draught: Option<f32>,
    pub status: Option<u8>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub speed: Option<f32>,
    pub course: Option<f32>,
    pub heading: Option<u16>,
    pub class_b: bool,
    /// Unix ms: first heard, last heard, last position.
    pub first_ms: u64,
    pub last_ms: u64,
    pub pos_ms: u64,
    pub messages: u32,
    /// Mean of the last few messages' power, dB full scale.
    pub power_db: f32,
    /// Which channel it was last heard on, 'A' or 'B'.
    pub channel: char,
    /// How much of the time since `last_ms` nobody listened (another band was open), so it is not silence.
    #[serde(default)]
    pub away_ms: u64,
}

impl Ship {
    fn apply(&mut self, u: &Update) {
        macro_rules! take {
            ($($f:ident),*) => { $(if u.$f.is_some() { self.$f = u.$f.clone(); })* };
        }
        take!(name, callsign, ship_type, length_m, beam_m, destination, draught, status);
        if u.msg_type == 5 {
            // it goes with the destination of the same message: none sent is none
            self.eta = u.eta;
        }
        self.class_b |= u.class_b;
        if u.lat.is_some() {
            (self.lat, self.lon, self.speed, self.course) = (u.lat, u.lon, u.speed, u.course);
            self.heading = u.heading;
        }
    }

    /// What it said about itself before, where it has not said it again yet.
    fn recall(&mut self, k: &Known) {
        macro_rules! fill {
            ($($f:ident),*) => { $(if self.$f.is_none() { self.$f = k.$f.clone(); })* };
        }
        fill!(name, callsign, ship_type, length_m, beam_m);
    }
}

/// What a ship says about itself that does not change with the voyage. It is sent only every 6 minutes, so it is kept
/// after the ship is dropped from the table, and read back from the ship log (`shiplog::known`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Known {
    pub name: Option<String>,
    pub callsign: Option<String>,
    pub ship_type: Option<u8>,
    pub length_m: Option<u16>,
    pub beam_m: Option<u16>,
}

impl Known {
    /// Take what `s` says over what was known.
    pub fn learn(&mut self, s: &Ship) {
        macro_rules! take {
            ($($f:ident),*) => { $(if s.$f.is_some() { self.$f = s.$f.clone(); })* };
        }
        take!(name, callsign, ship_type, length_m, beam_m);
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Info {
    /// Channels being decoded now.
    pub channels: Vec<f64>,
    /// Every ship heard lately, most recently heard first.
    pub ships: Vec<Ship>,
    /// Messages decoded since decoding started.
    pub heard: u64,
    /// The recording of both channels, while one runs.
    pub tape: Option<TapeInfo>,
    /// Where the last recording went, once stopped.
    pub last_tape: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct TapeInfo {
    pub path: String,
    pub bytes: u64,
    pub full: bool,
}

pub struct Ais {
    rate: u32,
    center: f64,
    channels: Vec<Channel>,
    ships: HashMap<u32, (Ship, VecDeque<f32>)>,
    /// Ships dropped from the table or read from the log, by MMSI.
    known: HashMap<u32, Known>,
    /// The log being read, until it arrives.
    reading: Option<Receiver<HashMap<u32, Known>>>,
    /// When listening stopped, while another band is open.
    paused_ms: Option<u64>,
    heard: u64,
    frames: Vec<Frame>,
    /// Ships changed since `take_fresh`, for the log.
    fresh: Vec<u32>,
    /// Messages heard as tagged NMEA lines, for the day's `.nmea` file, while `keep_nmea`.
    nmea: Vec<String>,
    keep_nmea: bool,
    seq: u8,
    tape: Option<tape::Tape>,
    last_tape: Option<String>,
    replay: Option<Replay>,
}

/// An NMEA file played back into the ship table at the pace it was heard (`SQUELCH_SHIPS_REPLAY`).
struct Replay {
    heard: VecDeque<nmea::Heard>,
    first_ms: u64,
    start_ms: u64,
}

impl Replay {
    fn open(path: &str) -> Option<Replay> {
        let text = std::fs::read_to_string(path).map_err(|e| eprintln!("squelch: ships replay {path}: {e}")).ok()?;
        let mut r = nmea::Reader::default();
        let heard: VecDeque<_> = text.lines().filter_map(|l| r.line(l)).collect();
        eprintln!("squelch: replaying {} AIS messages from {path}", heard.len());
        let first_ms = heard.iter().find_map(|h| h.t_ms).unwrap_or(0);
        Some(Replay { heard, first_ms, start_ms: now_ms() })
    }

    /// Messages due by `now`: those heard no later after the first than `now` is after the replay started.
    fn due(&mut self, now: u64) -> Vec<nmea::Heard> {
        let by = self.first_ms + now.saturating_sub(self.start_ms);
        let n = self.heard.iter().take_while(|h| h.t_ms.unwrap_or(self.first_ms) <= by).count();
        self.heard.drain(..n).collect()
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Ais {
    pub fn new(rate: u32) -> Self {
        let replay = std::env::var("SQUELCH_SHIPS_REPLAY").ok().and_then(|p| Replay::open(&p));
        Ais { rate, center: f64::NAN, channels: Vec::new(), ships: HashMap::new(), known: HashMap::new(), reading: None, paused_ms: None, heard: 0, frames: Vec::new(), fresh: Vec::new(), nmea: Vec::new(), keep_nmea: false, seq: 0, tape: None, last_tape: None, replay }
    }

    /// Another band is open: keep the ships, stop the recording and let go of the channels.
    pub fn pause(&mut self, now: u64) {
        if self.paused_ms.is_none() {
            self.set_tape(None);
            self.channels.clear();
            self.center = f64::NAN;
            self.paused_ms = Some(now);
        }
    }

    /// Listen again, with the ships as they were, less those too old by now.
    pub fn resume(&mut self, now: u64) {
        if let Some(at) = self.paused_ms.take() {
            for (s, _) in self.ships.values_mut() {
                s.away_ms += now.saturating_sub(at);
            }
            self.forget(now);
        }
    }

    pub fn listening(&self) -> bool {
        self.paused_ms.is_none()
    }

    /// Names, types and sizes from the ship log, sent once when it has been read.
    pub fn read_known(&mut self, from: Receiver<HashMap<u32, Known>>) {
        self.reading = Some(from);
    }

    /// Fill in the ships already here from the log, once it has been read. What was learned since stays.
    fn take_known(&mut self) {
        let Some(Ok(log)) = self.reading.as_ref().map(Receiver::try_recv) else { return };
        self.reading = None;
        for (mmsi, k) in log {
            self.known.entry(mmsi).or_insert(k);
        }
        for (s, _) in self.ships.values_mut() {
            if let Some(k) = self.known.get(&s.mmsi) {
                s.recall(k);
            }
        }
    }

    /// Drop the ships not heard for `FORGET_MS`, but not what they said about themselves.
    fn forget(&mut self, now: u64) {
        let known = &mut self.known;
        self.ships.retain(|&mmsi, (s, _)| {
            let keep = now.saturating_sub(s.last_ms) < FORGET_MS;
            if !keep {
                known.entry(mmsi).or_default().learn(s);
            }
            keep
        });
    }

    /// Keep each message heard as an NMEA line, for `take_nmea`.
    pub fn keep_nmea(&mut self, on: bool) {
        self.keep_nmea = on;
    }

    /// NMEA lines heard since the last call.
    pub fn take_nmea(&mut self) -> Vec<String> {
        std::mem::take(&mut self.nmea)
    }

    /// Start a recording of both channels in `dir`, or stop the one running (`None`).
    pub fn set_tape(&mut self, dir: Option<&std::path::Path>) {
        if let Some(t) = self.tape.take() {
            self.last_tape = t.finish().ok().map(|p| p.display().to_string());
        }
        if let Some(d) = dir {
            match tape::Tape::start(d, self.rate, now_ms()) {
                Ok(t) => self.tape = Some(t),
                Err(e) => eprintln!("squelch: ships recording in {}: {e}", d.display()),
            }
        }
    }

    /// One message that passed its CRC: into the ship table, and the NMEA lines if kept.
    fn heard(&mut self, bytes: &[u8], nbits: usize, power_db: f32, channel: char, now: u64) {
        if self.keep_nmea {
            self.seq = (self.seq + 1) % 10;
            self.nmea.extend(nmea::sentences(bytes, nbits, channel, self.seq).iter().map(|l| nmea::tagged(now, power_db, l)));
        }
        let Some(u) = msg::parse(bytes, nbits) else { return };
        self.heard += 1;
        let known = &self.known;
        let (s, powers) = self.ships.entry(u.mmsi).or_insert_with(|| {
            let mut s = Ship { mmsi: u.mmsi, first_ms: now, ..Default::default() };
            if let Some(k) = known.get(&u.mmsi) {
                s.recall(k);
            }
            (s, VecDeque::new())
        });
        s.apply(&u);
        s.last_ms = now;
        s.away_ms = 0;
        if u.lat.is_some() {
            s.pos_ms = now;
        }
        s.messages += 1;
        s.channel = channel;
        if powers.len() == POWERS {
            powers.pop_front();
        }
        powers.push_back(power_db);
        s.power_db = powers.iter().sum::<f32>() / powers.len() as f32;
        if !self.fresh.contains(&u.mmsi) {
            self.fresh.push(u.mmsi);
        }
    }

    /// Feed a block of the capture centred on `center` Hz; channels follow the centre when it moves.
    pub fn process(&mut self, iq: &[C32], center: f64) {
        self.process_at(iq, center, now_ms());
    }

    /// `process` on a given clock, for a recording decoded later (`tape::start_ms`).
    pub fn process_at(&mut self, iq: &[C32], center: f64, now: u64) {
        if (center - self.center).abs() > 1.0 || self.center.is_nan() {
            self.center = center;
            let half = self.rate as f64 * EDGE;
            self.channels = CHANNELS_HZ.iter().filter(|&&hz| (hz - center).abs() < half).map(|&hz| Channel::new(hz, hz - center, self.rate)).collect();
        }
        if let Some(t) = &mut self.tape {
            if let Err(e) = t.process(iq, center) {
                eprintln!("squelch: ships recording: {e}");
                self.set_tape(None);
            }
        }
        let mut frames = std::mem::take(&mut self.frames);
        for k in 0..self.channels.len() {
            let ch = &mut self.channels[k];
            ch.process(iq, &mut frames);
            let name = if ch.hz() == CHANNELS_HZ[0] { 'A' } else { 'B' };
            for f in frames.drain(..) {
                self.heard(&f.bytes, f.bytes.len() * 8, f.power_db, name, now);
            }
        }
        self.frames = frames;
        if let Some(r) = &mut self.replay {
            for h in r.due(now) {
                self.heard(&h.bytes, h.nbits, h.power_db.unwrap_or(-40.0), h.channel, now);
            }
        }
        self.take_known();
        self.forget(now);
    }

    /// Ships heard since the last call, as they stand now.
    pub fn take_fresh(&mut self) -> Vec<Ship> {
        std::mem::take(&mut self.fresh).into_iter().filter_map(|m| self.ships.get(&m).map(|(s, _)| s.clone())).collect()
    }

    pub fn info(&self) -> Info {
        let mut ships: Vec<Ship> = self.ships.values().map(|(s, _)| s.clone()).collect();
        ships.sort_by(|a, b| b.last_ms.cmp(&a.last_ms).then(a.mmsi.cmp(&b.mmsi)));
        let tape = self.tape.as_ref().map(|t| TapeInfo { path: t.path().display().to_string(), bytes: t.bytes(), full: t.full() });
        Info { channels: self.channels.iter().map(Channel::hz).collect(), ships, heard: self.heard, tape, last_tape: self.last_tape.clone() }
    }
}

/// A ship in the simulator: made-up identity, a straight course, and what it sends.
pub struct SimShip {
    pub mmsi: u32,
    pub name: &'static str,
    pub callsign: &'static str,
    pub ship_type: u8,
    pub length_m: u16,
    pub beam_m: u16,
    pub destination: &'static str,
    pub status: u8,
    pub lat: f64,
    pub lon: f64,
    pub speed: f32,
    pub course: f32,
    pub class_b: bool,
    /// Sends no name or size.
    pub anonymous: bool,
}

/// Seconds between a ship's positions and its static messages in the simulator.
const SIM_POSITION_S: f64 = 10.0;
const SIM_STATIC_S: f64 = 30.0;

/// `ships`' messages, `secs` long and then looping, as NRZI levels at 9600 baud with flags between them.
pub fn simulate(ships: &[SimShip], secs: f64) -> Vec<bool> {
    let n = (secs * phy::BAUD as f64) as usize;
    let mut bits: Vec<bool> = (0..n).map(|i| 0x7Eu8 >> (i % 8) & 1 == 1).collect();
    // each ship has its own moment in the cycle, as it would have its own slot
    for (k, s) in ships.iter().enumerate() {
        let mut t = 0.4 + k as f64 * SIM_POSITION_S / ships.len() as f64;
        let mut next_static = t;
        while t < secs - 1.0 {
            // nautical miles moved since the start
            let nm = s.speed as f64 * t / 3600.0;
            let c = (s.course as f64).to_radians();
            let lat = s.lat + nm * c.cos() / 60.0;
            let lon = s.lon + nm * c.sin() / (60.0 * s.lat.to_radians().cos());
            let heading = if s.speed > 0.0 { (s.course.round() as u16) % 360 } else { 511 };
            let mut send = |m: &[u8], at: f64| {
                let air = phy::on_air(m);
                let i = (at * phy::BAUD as f64) as usize;
                if i + air.len() < n {
                    bits[i..i + air.len()].copy_from_slice(&air);
                }
            };
            if s.class_b {
                send(&msg::position_b(s.mmsi, s.speed, lat, lon, s.course, heading), t);
            } else {
                send(&msg::position_a(s.mmsi, s.status, s.speed, lat, lon, s.course, heading), t);
            }
            if !s.anonymous && t >= next_static {
                if s.class_b {
                    let [a, b] = msg::static_b(s.mmsi, s.name, s.ship_type, s.callsign, s.length_m, s.beam_m);
                    send(&a, t + 0.2);
                    send(&b, t + 0.4);
                } else {
                    send(&msg::static_a(s.mmsi, s.callsign, s.name, s.ship_type, s.length_m, s.beam_m, s.length_m as f32 / 35.0, s.destination), t + 0.2);
                }
                next_static += SIM_STATIC_S;
            }
            t += SIM_POSITION_S;
        }
    }
    let mut level = false;
    phy::nrzi(&bits, &mut level)
}

/// `simulate` as a signal for `SimSource`: hard FSK at ±2400 Hz is MSK, which a GMSK receiver takes.
pub fn sim_signal(hz: f64, amp: f32, ships: &[SimShip], secs: f64) -> crate::device::SimSignal {
    let levels: Arc<[bool]> = simulate(ships, secs).into();
    crate::device::SimSignal { hz, amp, fm_dev: 2_400.0, am_depth: 0.0, tone_hz: phy::BAUD as f64, symbols: Some(levels) }
}

/// The simulator's ships, off San Diego. MMSIs and callsigns are made up.
pub fn sim_ships() -> (SimShip, Vec<SimShip>) {
    let ship = |mmsi, name, callsign, ship_type, length_m, beam_m, destination, status, lat, lon, speed, course| SimShip { mmsi, name, callsign, ship_type, length_m, beam_m, destination, status, lat, lon, speed, course, class_b: false, anonymous: false };
    let own = ship(999_000_101, "Coral Tide", "ZZ0101", 60, 294, 38, "San Diego", 0, 32.62, -117.25, 14.0, 200.0);
    let mut others = vec![
        ship(999_000_102, "Harbor Express", "ZZ0102", 40, 41, 12, "San Diego", 0, 32.708, -117.178, 12.0, 322.0),
        ship(999_000_103, "Mayan Star", "ZZ0103", 60, 311, 41, "San Diego", 5, 32.7175, -117.1755, 0.0, 0.0),
        ship(999_000_104, "Atlantic Cedar", "ZZ0104", 70, 183, 28, "Long Beach", 0, 32.55, -117.45, 12.0, 335.0),
        ship(999_000_105, "Gulf Pioneer", "ZZ0105", 80, 228, 32, "San Diego", 0, 32.45, -117.35, 11.0, 25.0),
        ship(999_000_106, "Don Chepe", "ZZ0106", 30, 12, 4, "", 7, 32.60, -117.30, 4.0, 300.0),
        ship(999_000_107, "", "", 0, 0, 0, "", 0, 32.70, -117.40, 9.0, 330.0),
        ship(999_000_108, "Blue Heron", "ZZ0108", 36, 13, 4, "", 8, 32.64, -117.21, 6.0, 185.0),
    ];
    others[5].anonymous = true;
    others[6].class_b = true;
    (own, others)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::{IqSource, SimSource};

    fn static_a(mmsi: u32, name: &str) -> Vec<u8> {
        msg::static_a(mmsi, "ZZ0101", name, 60, 294, 38, 8.0, "Cozumel")
    }

    fn position(mmsi: u32) -> Vec<u8> {
        msg::position_a(mmsi, 0, 14.0, 20.51, -86.97, 200.0, 200)
    }

    fn hear(a: &mut Ais, m: &[u8], now: u64) {
        a.heard(m, m.len() * 8, -20.0, 'A', now);
    }

    #[test]
    fn another_band_and_back_keeps_the_ships() {
        const MIN: u64 = 60_000;
        let mut a = Ais::new(2_400_000);
        hear(&mut a, &static_a(999_000_101, "Coral Tide"), MIN);
        hear(&mut a, &position(999_000_101), MIN);
        a.pause(2 * MIN);
        assert!(!a.listening());
        a.pause(5 * MIN);
        a.resume(7 * MIN);
        assert!(a.listening());
        let s = a.info().ships[0].clone();
        assert_eq!((s.name.as_deref(), s.first_ms, s.last_ms, s.messages, s.away_ms), (Some("CORAL TIDE"), MIN, MIN, 2, 5 * MIN));
        hear(&mut a, &position(999_000_101), 8 * MIN);
        assert_eq!(a.info().ships[0].away_ms, 0);

        // away for longer than a ship is kept: gone from the list, but its name comes back with its first message
        a.pause(8 * MIN);
        a.resume(8 * MIN + FORGET_MS);
        assert!(a.info().ships.is_empty());
        hear(&mut a, &position(999_000_101), 40 * MIN);
        let s = a.info().ships[0].clone();
        assert_eq!((s.name.as_deref(), s.length_m, s.destination, s.first_ms, s.messages), (Some("CORAL TIDE"), Some(294), None, 40 * MIN, 1));
    }

    #[test]
    fn the_log_names_ships_until_they_name_themselves() {
        let mut a = Ais::new(2_400_000);
        let (tx, rx) = std::sync::mpsc::channel();
        a.read_known(rx);
        hear(&mut a, &position(1), 1000);
        a.process_at(&[], CENTER_HZ, 1000);
        assert_eq!(a.info().ships[0].name, None);
        let known = |n: &str| Known { name: Some(n.into()), ..Default::default() };
        tx.send(HashMap::from([(1, known("ONE")), (2, known("OLD NAME"))])).unwrap();
        a.process_at(&[], CENTER_HZ, 1000);
        hear(&mut a, &position(2), 2000);
        let name = |a: &Ais, m: u32| a.info().ships.iter().find(|s| s.mmsi == m).unwrap().name.clone().unwrap();
        assert_eq!((name(&a, 1), name(&a, 2)), ("ONE".into(), "OLD NAME".into()));
        hear(&mut a, &static_a(2, "New Name"), 3000);
        assert_eq!(name(&a, 2), "NEW NAME");
    }

    #[test]
    fn hears_the_simulated_ships() {
        let rate = 2_400_000;
        let (own, others) = sim_ships();
        let secs = 12.0;
        let signals = vec![sim_signal(CHANNELS_HZ[0], 0.3, &[own], secs), sim_signal(CHANNELS_HZ[1], 0.03, &others, secs)];
        let mut src = SimSource::new(rate, signals, false);
        src.set_center(CENTER_HZ as u32).unwrap();
        let mut a = Ais::new(rate);
        let (mut raw, mut iq) = (vec![0u8; 131_072], Vec::new());
        for _ in 0..(secs * rate as f64 / 65_536.0) as usize {
            src.read(&mut raw).unwrap();
            crate::dsp::u8_to_iq(&raw, &mut iq);
            a.process(&iq, CENTER_HZ);
        }
        let info = a.info();
        assert_eq!(info.channels, CHANNELS_HZ.to_vec());
        let by = |m: u32| info.ships.iter().find(|s| s.mmsi == m).unwrap_or_else(|| panic!("{m} not heard: {:?}", info.ships));
        let coral = by(999_000_101);
        assert_eq!((coral.name.as_deref(), coral.ship_type, coral.length_m, coral.channel), (Some("CORAL TIDE"), Some(60), Some(294), 'A'));
        assert!((coral.lat.unwrap() - 32.62).abs() < 0.01 && coral.speed == Some(14.0), "{coral:?}");
        assert_eq!(by(999_000_108).name.as_deref(), Some("BLUE HERON"));
        assert!(by(999_000_108).class_b);
        assert_eq!(by(999_000_107).name, None);
        assert_eq!(info.ships.len(), 8);
        let loudest = info.ships.iter().max_by(|a, b| a.power_db.total_cmp(&b.power_db)).unwrap();
        assert_eq!(loudest.mmsi, 999_000_101);
        assert!(info.ships.iter().all(|s| s.mmsi == 999_000_101 || s.power_db < loudest.power_db - 10.0), "{:?}", info.ships);
    }
}
