//! APRS: hams' cars, walkers, weather stations and relays, each telling where it is on 144.390 MHz.

pub mod msg;
pub mod phy;

use crate::ais::now_ms;
use crate::dsp::C32;
use msg::{Packet, Weather};
use phy::Channel;
use serde::Serialize;
use std::collections::HashMap;

/// The North American channel.
pub const CHANNEL_HZ: f64 = 144_390_000.0;
/// Hardware centre for it: off the channel, so the dongle's DC spike is not on it.
pub const CENTER_HZ: f64 = 144_700_000.0;
/// A channel this far from the capture centre is in the dongle's filter roll-off.
const EDGE: f64 = 0.45;
/// A station is dropped this long after its last packet; many send only every half hour.
const FORGET_MS: u64 = 90 * 60 * 1000;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Station {
    /// Its callsign, or the object's own name.
    pub name: String,
    /// Who sent it, when it is an object.
    pub by: Option<String>,
    /// Symbol table and code, two characters.
    pub symbol: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub course: Option<f32>,
    pub speed_kn: Option<f32>,
    pub alt_ft: Option<f32>,
    pub weather: Option<Weather>,
    pub comment: String,
    pub status: Option<String>,
    /// The last message it sent another station: to whom, and the text.
    pub message: Option<(String, String)>,
    /// The relays the last packet came through; empty when heard straight from the station.
    pub via: Vec<String>,
    /// Packets heard.
    pub heard: u32,
    pub at_ms: u64,
    /// When the position came; 0 with none.
    pub pos_ms: u64,
    pub power_db: f32,
}

#[derive(Clone, Debug, Serialize)]
pub struct Info {
    /// The channel is in the capture and being decoded.
    pub listening: bool,
    pub stations: Vec<Station>,
    /// Packets decoded since decoding started.
    pub heard: u64,
}

pub struct Aprs {
    rate: u32,
    center: f64,
    channel: Option<Channel>,
    stations: HashMap<String, Station>,
    heard: u64,
    frames: Vec<phy::Frame>,
}

impl Aprs {
    pub fn new(rate: u32) -> Self {
        Aprs { rate, center: f64::NAN, channel: None, stations: HashMap::new(), heard: 0, frames: Vec::new() }
    }

    /// Feed a block of the capture centred on `center` Hz.
    pub fn process(&mut self, iq: &[C32], center: f64) {
        self.process_at(iq, center, now_ms());
    }

    pub fn process_at(&mut self, iq: &[C32], center: f64, now: u64) {
        if self.center.is_nan() || (center - self.center).abs() > 1.0 {
            self.center = center;
            let off = CHANNEL_HZ - center;
            self.channel = (off.abs() < self.rate as f64 * EDGE).then(|| Channel::new(off, self.rate));
        }
        let Some(ch) = &mut self.channel else { return };
        let mut frames = std::mem::take(&mut self.frames);
        ch.process(iq, &mut frames);
        for f in frames.drain(..) {
            if let Some(p) = msg::parse(&f.bytes) {
                self.take(p, f.power_db, now);
            }
        }
        self.frames = frames;
        self.stations.retain(|_, s| now.saturating_sub(s.at_ms) < FORGET_MS);
    }

    fn take(&mut self, p: Packet, power_db: f32, now: u64) {
        self.heard += 1;
        let name = p.object.clone().unwrap_or_else(|| p.from.clone());
        if p.gone {
            self.stations.remove(&name);
            return;
        }
        let s = self.stations.entry(name.clone()).or_default();
        s.name = name;
        s.by = p.object.is_some().then_some(p.from);
        if p.lat.is_some() {
            (s.lat, s.lon, s.pos_ms) = (p.lat, p.lon, now);
            (s.course, s.speed_kn, s.alt_ft) = (p.course, p.speed_kn, p.alt_ft);
            s.comment = p.comment;
        }
        if p.symbol.is_some() {
            s.symbol = p.symbol;
        }
        if p.weather.is_some() {
            s.weather = p.weather;
        }
        if p.status.is_some() {
            s.status = p.status;
        }
        if p.message.is_some() {
            s.message = p.message;
        }
        s.via = p.via;
        s.heard += 1;
        s.at_ms = now;
        s.power_db = power_db;
    }

    pub fn info(&self) -> Info {
        let mut stations: Vec<Station> = self.stations.values().cloned().collect();
        stations.sort_by(|a, b| a.name.cmp(&b.name));
        Info { listening: self.channel.is_some(), stations, heard: self.heard }
    }
}

/// The simulator's stations near San Diego, as one signal that repeats. Callsigns and places are made up.
pub fn sim_signal(amp: f32) -> crate::device::SimSignal {
    let said: [(&str, &[&str], &[u8]); 7] = [
        ("N0CALL-9", &["WIDE1-1"], b"!3246.10N/11709.20W>075/048/A=000310 Commuting"),
        ("N0CALL-7", &["N0RLY-3*", "WIDE2-1"], b"!3301.00N/11658.00W[240/002/A=001720 On foot"),
        ("N0WX", &["WIDE2-1"], b"!3236.40N/11703.30W_310/009g017t064r000h41b10142Garden station"),
        ("N0RLY-3", &[], b"!3241.80N/11656.00W#PHG5830Lookout relay"),
        ("N0HOME", &["N0RLY-3*"], b"=3252.70N/11712.80W-Listening on 146.52"),
        ("N0CALL-11", &["WIDE2-1"], b"!3305.30N/11640.70WO120/031/A=061200 School balloon"),
        ("N0HOME", &[], b";FIELD DAY*092345z3246.20N/11713.90W;Come and visit"),
    ];
    // a square wave of the tones: at this rate a half wave is 11 or 6 symbols long
    const RATE: usize = 26_400;
    let mut on = Vec::new();
    let mut phase = 0.0f64;
    for (from, via, info) in said {
        let mut bits: Vec<bool> = (0..240).map(|i| 0x7Eu8 >> (i % 8) & 1 == 1).collect();
        bits.extend(crate::ais::phy::on_air(&msg::frame(from, "APRS", via, info)).into_iter().skip(24));
        // flags to the end of the turn, so the next one follows cleanly
        bits.extend((0..960).map(|i| 0x7Eu8 >> (i % 8) & 1 == 1));
        let mut level = false;
        for low in crate::ais::phy::nrzi(&bits, &mut level) {
            for _ in 0..RATE / phy::BAUD as usize {
                phase = (phase + if low { phy::LOW_HZ } else { phy::HIGH_HZ } as f64 / RATE as f64).fract();
                on.push(phase < 0.5);
            }
        }
    }
    crate::device::SimSignal { hz: CHANNEL_HZ, amp, fm_dev: 3_000.0, am_depth: 0.0, tone_hz: RATE as f64, symbols: Some(on.into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::{IqSource, SimSource};

    #[test]
    fn hears_the_simulated_stations() {
        let mut src = SimSource::new(2_400_000, vec![sim_signal(0.1)], false);
        src.set_center(CENTER_HZ as u32).unwrap();
        let mut a = Aprs::new(src.sample_rate());
        let mut raw = vec![0u8; 262_144];
        let mut iq = Vec::new();
        for _ in 0..(16 * src.sample_rate() as usize / (raw.len() / 2)) {
            let n = src.read(&mut raw).unwrap();
            iq.clear();
            crate::dsp::u8_to_iq(&raw[..n], &mut iq);
            a.process_at(&iq, CENTER_HZ, 1_000);
        }
        let got = a.info();
        let names: Vec<&str> = got.stations.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["FIELD DAY", "N0CALL-11", "N0CALL-7", "N0CALL-9", "N0HOME", "N0RLY-3", "N0WX"]);
        assert_eq!(got.stations[2].via, ["N0RLY-3"]);
        assert_eq!(got.stations[6].weather.unwrap().temp_f, Some(64.0));
        assert_eq!(got.stations[0].by.as_deref(), Some("N0HOME"));
    }

    #[test]
    fn a_station_goes_when_its_object_is_taken_down_or_it_falls_silent() {
        let mut a = Aprs::new(2_400_000);
        let mut say = |info: &[u8], now: u64| {
            a.take(msg::parse(&msg::frame("N0CALL", "APRS", &[], info)).unwrap(), -30.0, now);
            a.stations.len()
        };
        assert_eq!(say(b";AID      *092345z4903.50N/07201.75WA", 0), 1);
        assert_eq!(say(b">up", 0), 2);
        assert_eq!(say(b";AID      _092345z4903.50N/07201.75WA", 1), 1);
        a.process_at(&[C32::new(0.0, 0.0); 64], CENTER_HZ, FORGET_MS + 1);
        assert!(a.stations.is_empty());
    }
}
