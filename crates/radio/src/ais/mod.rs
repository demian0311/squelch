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
}

impl Ship {
    fn apply(&mut self, u: &Update) {
        macro_rules! take {
            ($($f:ident),*) => { $(if u.$f.is_some() { self.$f = u.$f.clone(); })* };
        }
        take!(name, callsign, ship_type, length_m, beam_m, destination, draught, status);
        self.class_b |= u.class_b;
        if u.lat.is_some() {
            (self.lat, self.lon, self.speed, self.course) = (u.lat, u.lon, u.speed, u.course);
            self.heading = u.heading;
        }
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
        Ais { rate, center: f64::NAN, channels: Vec::new(), ships: HashMap::new(), heard: 0, frames: Vec::new(), fresh: Vec::new(), nmea: Vec::new(), keep_nmea: false, seq: 0, tape: None, last_tape: None, replay }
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
        let (s, powers) = self.ships.entry(u.mmsi).or_insert_with(|| (Ship { mmsi: u.mmsi, first_ms: now, ..Default::default() }, VecDeque::new()));
        s.apply(&u);
        s.last_ms = now;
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
        self.ships.retain(|_, (s, _)| now.saturating_sub(s.last_ms) < FORGET_MS);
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

/// The simulator's ships, off Cozumel. MMSIs and callsigns are made up.
pub fn sim_ships() -> (SimShip, Vec<SimShip>) {
    let ship = |mmsi, name, callsign, ship_type, length_m, beam_m, destination, status, lat, lon, speed, course| SimShip { mmsi, name, callsign, ship_type, length_m, beam_m, destination, status, lat, lon, speed, course, class_b: false, anonymous: false };
    let own = ship(999_000_101, "Coral Tide", "ZZ0101", 60, 294, 38, "Cozumel", 0, 20.51, -86.97, 14.0, 200.0);
    let mut others = vec![
        ship(999_000_102, "Cozumel Express", "ZZ0102", 40, 41, 12, "Cozumel", 0, 20.56, -87.01, 22.0, 140.0),
        ship(999_000_103, "Mayan Star", "ZZ0103", 60, 311, 41, "Cozumel", 5, 20.43, -86.97, 0.0, 0.0),
        ship(999_000_104, "Atlantic Cedar", "ZZ0104", 70, 183, 28, "Houston", 0, 20.70, -86.62, 12.0, 10.0),
        ship(999_000_105, "Gulf Pioneer", "ZZ0105", 80, 228, 32, "Freeport", 0, 20.22, -86.68, 11.0, 25.0),
        ship(999_000_106, "Don Chepe", "ZZ0106", 30, 12, 4, "", 7, 20.62, -86.84, 4.0, 300.0),
        ship(999_000_107, "", "", 0, 0, 0, "", 0, 20.36, -86.80, 9.0, 60.0),
        ship(999_000_108, "Blue Heron", "ZZ0108", 36, 13, 4, "", 8, 20.33, -87.12, 6.0, 175.0),
    ];
    others[5].anonymous = true;
    others[6].class_b = true;
    (own, others)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::{IqSource, SimSource};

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
        assert!((coral.lat.unwrap() - 20.51).abs() < 0.01 && coral.speed == Some(14.0), "{coral:?}");
        assert_eq!(by(999_000_108).name.as_deref(), Some("BLUE HERON"));
        assert!(by(999_000_108).class_b);
        assert_eq!(by(999_000_107).name, None);
        assert_eq!(info.ships.len(), 8);
        let loudest = info.ships.iter().max_by(|a, b| a.power_db.total_cmp(&b.power_db)).unwrap();
        assert_eq!(loudest.mmsi, 999_000_101);
        assert!(info.ships.iter().all(|s| s.mmsi == 999_000_101 || s.power_db < loudest.power_db - 10.0), "{:?}", info.ships);
    }
}
