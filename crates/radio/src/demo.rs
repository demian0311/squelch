//! Demo mode: made-up data for every screen while the simulated receiver stands in for a dongle (`docs/agents/demo.md`).
//!
//! `fill` writes over the status of whichever decoders the page switched on, so a screen gets its data by asking for it,
//! as with a real radio. Everything is worked out from the clock, nothing is stored. Compiled only with the `demo`
//! feature, which no shipped build has.
//!
//! Nothing here may point at a real person or aircraft: addresses are from ICAO's temporary block, call signs end in a
//! Q code (QRA to QUZ), which is never issued.

use crate::adsb::Aircraft;
use crate::demod::Mode;
use crate::detect::Detected;
use crate::engine::{Place, Status};
use crate::{acars, ais, cw, dmr, ft8, p25, rds};
use std::time::Instant;

/// The harbour everything is set round: downtown San Diego. The simulator's ships, balloon and hams are placed by it too.
pub const PLACE: (f64, f64) = (32.7157, -117.1611);
const PLACE_NAME: &str = "San Diego";
const NM_PER_DEG: f64 = 60.0;
/// ICAO's block for temporary addresses: no aircraft has one for good, so no lookup finds somebody's.
const FIRST_ADDRESS: u32 = 0xF0_0000;

/// The calls of one receiver: one starts every `every` seconds and lasts `lasts`.
struct Beat {
    every: f64,
    lasts: f64,
}

impl Beat {
    /// Which call is the newest at `t`, and whether it is still on.
    fn at(&self, t: f64) -> (i64, bool) {
        let n = (t / self.every).floor();
        (n as i64, t - n * self.every < self.lasts)
    }
    fn start(&self, n: i64) -> f64 {
        n as f64 * self.every
    }
}

/// Spreads a counter over `0..n` without a visible order.
fn pick(seed: i64, n: usize) -> usize {
    let mut x = (seed as u64).wrapping_add(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    ((x ^ (x >> 31)) % n as u64) as usize
}

/// `nm` nautical miles from a place on a course.
fn ahead((lat, lon): (f64, f64), course: f64, nm: f64) -> (f64, f64) {
    let c = course.to_radians();
    (lat + nm * c.cos() / NM_PER_DEG, lon + nm * c.sin() / (NM_PER_DEG * lat.to_radians().cos()))
}

enum Path {
    /// Straight, from one height to another in `secs`; then the next flight takes its place.
    Line { from: (f64, f64), course: f64, secs: f64, alt: (f64, f64) },
    /// Round and round over one spot.
    Circle { over: (f64, f64), nm: f64, alt: f64 },
}

struct Flight {
    /// Airline code and first flight number, or a whole callsign.
    airline: &'static str,
    number: u32,
    /// The airline's two letters, as its messages carry them; empty sends none.
    iata: &'static str,
    /// ICAO type designator, for the drawing.
    kind: &'static str,
    category: &'static str,
    speed: f64,
    squawk: &'static str,
    path: Path,
}

const FLIGHTS: [Flight; 9] = [
    // down to the airport from the east, and out over the sea
    Flight { airline: "SWA", number: 2101, iata: "WN", kind: "B738", category: "Large", speed: 190.0, squawk: "4512", path: Path::Line { from: (32.690, -116.560), course: 274.6, secs: 602.0, alt: (8_600.0, 100.0) } },
    Flight { airline: "ASA", number: 1104, iata: "AS", kind: "B739", category: "Large", speed: 270.0, squawk: "2741", path: Path::Line { from: (32.735, -117.205), course: 275.0, secs: 540.0, alt: (400.0, 17_500.0) } },
    Flight { airline: "DAL", number: 2310, iata: "DL", kind: "A321", category: "Large", speed: 300.0, squawk: "3366", path: Path::Line { from: (33.250, -117.900), course: 146.0, secs: 480.0, alt: (16_000.0, 6_000.0) } },
    // passing high over
    Flight { airline: "UAL", number: 1530, iata: "UA", kind: "B789", category: "Heavy", speed: 480.0, squawk: "1033", path: Path::Line { from: (33.950, -118.050), course: 152.0, secs: 1_000.0, alt: (37_000.0, 37_000.0) } },
    Flight { airline: "AAL", number: 2690, iata: "AA", kind: "A320", category: "Large", speed: 450.0, squawk: "6215", path: Path::Line { from: (32.150, -118.500), course: 62.0, secs: 960.0, alt: (33_000.0, 35_000.0) } },
    Flight { airline: "FDX", number: 1210, iata: "FX", kind: "B77L", category: "Heavy", speed: 490.0, squawk: "5120", path: Path::Line { from: (32.950, -115.800), course: 283.0, secs: 1_100.0, alt: (39_000.0, 30_000.0) } },
    // low and close
    Flight { airline: "HELI5", number: 0, iata: "", kind: "EC35", category: "Helicopter", speed: 75.0, squawk: "1200", path: Path::Circle { over: (32.700, -117.165), nm: 1.6, alt: 900.0 } },
    Flight { airline: "TRAIN2", number: 0, iata: "", kind: "C172", category: "Light", speed: 95.0, squawk: "1200", path: Path::Circle { over: (32.826, -116.972), nm: 2.5, alt: 2_800.0 } },
    Flight { airline: "SURVEY1", number: 0, iata: "", kind: "PC12", category: "Medium", speed: 170.0, squawk: "0421", path: Path::Circle { over: (32.950, -117.250), nm: 5.0, alt: 9_500.0 } },
];

impl Flight {
    /// Which flight of this row is in the air, and for how long it has been. `row` sets the rows apart.
    fn leg(&self, row: usize, t: f64) -> (u32, f64) {
        match self.path {
            Path::Circle { .. } => (0, t),
            Path::Line { secs, .. } => {
                // the first ones are already under way, so the map is not empty at the start
                let t = t + secs * (0.15 + 0.6 * (row as f64 * 0.37).fract());
                ((t / secs) as u32, t % secs)
            }
        }
    }

    fn icao(row: usize, n: u32) -> String {
        format!("{:06x}", FIRST_ADDRESS + ((row as u32) << 8) + n % 256)
    }

    fn callsign(&self, n: u32) -> String {
        if self.number == 0 { self.airline.into() } else { format!("{}{}", self.airline, self.number + n % 90) }
    }

    fn aircraft(&self, row: usize, t: f64) -> Aircraft {
        let (n, flown) = self.leg(row, t);
        let nm = self.speed * flown / 3600.0;
        let (at, course, alt, climb) = match self.path {
            Path::Line { from, course, secs, alt: (a, b) } => (ahead(from, course, nm), course, a + (b - a) * flown / secs, (b - a) / secs * 60.0),
            Path::Circle { over, nm: r, alt } => {
                let turned = (nm / r).to_degrees();
                (ahead(over, turned, r), (turned + 90.0) % 360.0, alt, 0.0)
            }
        };
        // transponders send heights in 25 ft steps and climbs in 64 ft/min steps
        let alt = (alt / 25.0).round() as i32 * 25;
        // each is heard a moment ago, not all at once
        let age = ((t * 1.3 + row as f64 * 0.31).fract() * 0.8) as f32;
        Aircraft {
            icao: Self::icao(row, n),
            callsign: Some(self.callsign(n)),
            alt_ft: Some(alt),
            speed_kt: Some(self.speed as f32),
            heading_deg: Some(course as f32),
            airspeed: false,
            vrate_fpm: Some((climb / 64.0).round() as i32 * 64),
            lat: Some(at.0),
            lon: Some(at.1),
            age_s: age,
            pos_age_s: Some(age),
            messages: 20 + (flown * 3.0) as u32,
            snr_db: 12.0 + row as f32,
            registration: None,
            country: None,
            category: Some(self.category),
            squawk: Some(self.squawk.into()),
            emergency: None,
            advisory: false,
            alert: false,
            spi: false,
            on_ground: Some(false),
            gnss_alt_ft: Some(alt - 75),
            selected_alt_ft: None,
            selected_alt_fms: false,
            selected_heading_deg: None,
            baro_hpa: Some(1014.0),
            modes: vec![],
            adsb_version: Some(2),
            broadcasting: true,
            seen_s: flown as f32,
        }
    }
}

/// The type of a demo aircraft, which no list has.
pub fn plane_type(icao: &str) -> Option<&'static str> {
    let row = u32::from_str_radix(icao, 16).ok()?.checked_sub(FIRST_ADDRESS)? >> 8;
    FLIGHTS.get(row as usize).map(|f| f.kind)
}

const MESSAGE_EVERY: f64 = 9.0;
/// Label and text of an aircraft's message.
const SAID: [(&str, &str); 6] = [
    ("H1", "ENGINE REPORT N1 88.4 88.6 EGT 612 618 FF 2540 2560 OIL OK"),
    ("16", "POSITION N32.7 W117.2 ON TIME"),
    ("5U", "REQUEST WEATHER KSAN KLAX KPHX"),
    ("3F", "ETA GATE 14 IN 22 MIN"),
    ("QQ", "OFF 1432 FUEL 118"),
    ("H1", "CABIN: COFFEE MAKER AFT GALLEY INOP. PLEASE MEET WITH MAINTENANCE"),
];

/// Group, encrypted and two-slot (TDMA) of the demo tower's calls.
const GROUPS: [(u16, bool, bool); 6] = [(1101, false, false), (1205, false, false), (1310, false, false), (2044, false, false), (3001, true, false), (4120, false, true)];
/// Which of them ten calls come from: the first ones talk most.
const SHARE: [usize; 10] = [0, 0, 0, 1, 1, 2, 2, 3, 4, 5];
const TOWER_CALLS: Beat = Beat { every: 14.0, lasts: 8.0 };
/// The search for a tower takes this long, so its look can be seen.
const SEARCH_SECS: f64 = 4.0;
/// Calls and ships go back this far before the start, so the bars are filled and the ships are known.
const PAST_SECS: f64 = p25::WINDOW_MIN as f64 * 60.0;

const DMR_CALLS: Beat = Beat { every: 24.0, lasts: 11.0 };
const REPEATER_CALLS: Beat = Beat { every: 12.0, lasts: 8.0 };

/// Call signs nobody has, each with a real square of its country.
const HAMS: [(&str, &str); 16] = [
    ("W1QRA", "FN42"), ("K4QRB", "EM73"), ("W9QRG", "EN61"), ("N7QRL", "CN87"), ("K0QRM", "DM79"), ("W5QRN", "EM12"),
    ("VE3QRP", "FN03"), ("XE2QRQ", "DL95"), ("JA1QRS", "PM95"), ("VK2QRT", "QF56"), ("ZL1QRU", "RF72"), ("PY2QRV", "GG66"),
    ("LU5QRX", "GF05"), ("DL1QRZ", "JO62"), ("G4QSB", "IO91"), ("KH6QSL", "BL11"),
];

/// Name and what plays, for the simulator's FM stations.
const STATIONS: [(f64, &str, &str, &str, &str); 5] = [
    (100.3, "HARBOUR", "Rock", "Low Tide Avenue", "The Made Ups"),
    (100.7, "NEWS DEM", "News", "", ""),
    (101.1, "DEMO FM", "Top 40", "Nobody On The Air", "Sample and Hold"),
    (101.9, "JAZZ DEM", "Jazz", "Blue Placeholder", "The Test Tones"),
    (102.3, "OLDIES", "Oldies", "Simulated Summer", "Noise Floor"),
];

const MORSE: &str = "CQ CQ CQ DE K6QRP K6QRP K   K6QRP DE W7QSO GM UR RST 579 579 IN DEMO BAY NAME PAT K   ";
/// 18 words per minute is this many characters a second.
const MORSE_CPS: f64 = 1.5;

/// The balloon goes up from Miramar, drifts east, and starts over.
const BALLOON_FROM: (f64, f64) = (32.85, -117.12);
const BALLOON_SECS: f64 = 5_400.0;
const BALLOON_CLIMB: f64 = 5.0;
const BALLOON_WIND: f64 = 14.0;

/// How far a simulated ship goes before it turns back, nautical miles; the ferry stays in the bay.
const SHIP_NM: f64 = 4.0;
const FERRY_NM: f64 = 0.7;

/// What a made-up signal looks like on the waterfall.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Look {
    /// One steady tone, a bin wide.
    Tone,
    /// Voice on one sideband: ragged, and it follows the syllables.
    Voice,
    /// A carrier with voice on it, FM or AM.
    Carrier,
}

/// A signal on the air now, painted into the spectrum rows.
#[derive(Clone, Copy, Debug)]
struct Spot {
    /// The middle of it.
    hz: f64,
    width: f64,
    snr: f32,
    look: Look,
}

/// Where hams talk on one sideband: from, to, how many stations, and whether on the lower one.
const VOICES: [(f64, f64, usize, bool); 6] = [(3.80e6, 4.00e6, 7, true), (7.13e6, 7.30e6, 7, true), (14.155e6, 14.345e6, 8, false), (28.31e6, 28.50e6, 6, false), (50.11e6, 50.21e6, 3, false), (144.19e6, 144.21e6, 1, false)];
/// Where they send Morse: from, to, how many.
const KEYS: [(f64, f64, usize); 6] = [(3.51e6, 3.56e6, 4), (7.01e6, 7.045e6, 5), (10.103e6, 10.128e6, 4), (14.01e6, 14.06e6, 6), (28.02e6, 28.06e6, 4), (144.05e6, 144.09e6, 2)];
/// FM and AM channels with somebody on now and then.
const CHANNELS: [f64; 27] = [
    27.025e6, 27.065e6, 27.185e6, 27.205e6, 29.600e6, // CB and 10 m FM
    118.7e6, 119.6e6, 121.9e6, 123.05e6, // airfields
    156.45e6, 156.65e6, 156.8e6, 157.1e6, // marine
    160.815e6, 161.1e6, 151.88e6, 154.6e6, // railroad and shops
    145.05e6, 146.55e6, 147.54e6, 223.5e6, 224.9e6, 446.0e6, // hams
    462.5625e6, 462.6125e6, 462.675e6, 467.5625e6, // family radios
];
/// Repeater outputs used until the Repeaters screen has said which are near.
const OUTPUTS: [f64; 8] = [145.12e6, 146.64e6, 146.88e6, 147.15e6, 147.21e6, 447.32e6, 448.8e6, 449.5e6];
/// One dit of the Morse on the waterfall. Its pattern is made up; the words are in `MORSE`.
const DIT_SECS: f64 = 0.067;
/// A signal gone this long still keeps the speaker quiet: the squelch closes a little after it.
const TAIL_SECS: f64 = 1.5;
/// Bins of the spectrum are wider than a tone, and each row a little different.
const RAGGED_DB: f32 = 5.0;

/// Whether station `id` is sending at `t`: overs of 5 to 14 s, with pauses of 3 to 15.
fn sending(id: i64, t: f64) -> bool {
    let every = 12.0 + pick(id, 14) as f64;
    let n = ((t + pick(id + 31, 25) as f64) / every).floor();
    t + pick(id + 31, 25) as f64 - n * every < 5.0 + pick(id * 977 + n as i64, 5) as f64 + (every - 12.0) * 0.3
}

/// `n` places between two frequencies, evenly spread but not on a grid.
fn spread(lo: f64, hi: f64, n: usize) -> impl Iterator<Item = (i64, f64)> {
    let step = (hi - lo) / n as f64;
    (0..n).map(move |i| {
        let id = (lo / 1e3) as i64 * 100 + i as i64;
        (id, lo + step * (i as f64 + 0.15 + pick(id, 70) as f64 / 100.0))
    })
}

pub struct Demo {
    /// Repeater outputs near, once the Repeaters screen has told, and rows painted so far.
    outputs: Vec<f64>,
    rows: i64,
    began: Instant,
    /// Unix ms when it began.
    began_ms: u64,
    hold: Option<u16>,
    skip: Vec<u16>,
    dials: Vec<ft8::Dial>,
    /// When the search for a tower began, and the frequency Morse is read on since when.
    tower_at: Option<f64>,
    morse_at: Option<(f64, f64)>,
}

impl Demo {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Demo { outputs: OUTPUTS.to_vec(), rows: 0, began: Instant::now(), began_ms: ais::now_ms(), hold: None, skip: Vec::new(), dials: Vec::new(), tower_at: None, morse_at: None }
    }

    /// The talkgroup held and those skipped (`Command::P25Picks`).
    pub fn picks(&mut self, hold: Option<u16>, skip: &[u16]) {
        (self.hold, self.skip) = (hold, skip.to_vec());
    }

    pub fn dials(&mut self, dials: &[ft8::Dial]) {
        self.dials = dials.to_vec();
    }

    pub fn fill(&mut self, s: &mut Status) {
        self.fill_at(s, self.began.elapsed().as_secs_f64());
    }

    fn fill_at(&mut self, s: &mut Status, t: f64) {
        let now_ms = self.began_ms + (t * 1000.0) as u64;
        s.place = Some(Place { at: format!("{}, {}", PLACE.0, PLACE.1), name: PLACE_NAME });
        if let Some(a) = &mut s.adsb {
            a.aircraft = FLIGHTS.iter().enumerate().map(|(i, f)| f.aircraft(i, t)).collect();
            a.frames_per_sec = 3.0 * a.aircraft.len() as f32;
        }
        if let Some(a) = &mut s.acars {
            self.messages(a, t);
        }
        if let Some(ships) = &mut s.ships {
            ships.ships = sail(t, self.began_ms);
        }
        for b in &mut s.sondes {
            let up = t % BALLOON_SECS;
            let at = ahead(BALLOON_FROM, 80.0, BALLOON_WIND * up / 1852.0);
            (b.lat, b.lon, b.alt_m) = (Some(at.0), Some(at.1), Some(1_500.0 + BALLOON_CLIMB * up));
            (b.speed_ms, b.heading_deg, b.climb_ms) = (Some(BALLOON_WIND as f32), Some(80.0), Some(BALLOON_CLIMB as f32));
        }
        self.tower_at = s.p25.is_some().then(|| self.tower_at.unwrap_or(t));
        if let (Some(p), Some(since)) = (&mut s.p25, self.tower_at) {
            *p = self.tower(t, t - since, s.tuned_hz);
        }
        if let Some(d) = &mut s.dmr {
            *d = two_slots(t);
        }
        if let Some(r) = &mut s.repeaters {
            self.outputs = r.channels.iter().map(|c| c.hz).collect();
            repeaters(r, &mut s.signals, t);
        }
        if let Some(f) = &mut s.ft8 {
            self.slots(f, now_ms as i64);
        }
        self.morse_at = s.cw.is_some().then(|| self.morse_at.filter(|m| m.0 == s.tuned_hz).unwrap_or((s.tuned_hz, t)));
        if let (Some(c), Some((_, since))) = (&mut s.cw, self.morse_at) {
            *c = morse(t - since);
        }
        if s.mode == Mode::Wfm {
            station(s);
        }
    }

    fn messages(&self, a: &mut acars::Info, t: f64) {
        let newest = (t / MESSAGE_EVERY) as i64;
        let airline: Vec<usize> = (0..FLIGHTS.len()).filter(|&i| !FLIGHTS[i].iata.is_empty()).collect();
        a.heard = newest as u64;
        // the page may miss a status, so the last two ride in each
        a.messages = ((newest - 1).max(1)..=newest)
            .map(|id| {
                let at = id as f64 * MESSAGE_EVERY;
                let row = airline[pick(id, airline.len())];
                let f = &FLIGHTS[row];
                let (n, _) = f.leg(row, at);
                let (label, text) = SAID[pick(id + 1_000, SAID.len())];
                acars::Message {
                    id: id as u64,
                    at_ms: self.began_ms + (at * 1000.0) as u64,
                    hz: acars::US_CHANNELS_HZ[1 + pick(id + 2_000, 5)],
                    mode: '2',
                    label: label.into(),
                    block_id: char::from(b'0' + (id % 10) as u8),
                    msn: format!("M{:02}A", id % 100),
                    flight: format!("{}{:04}", f.iata, f.number + n % 90),
                    text: text.into(),
                    ..Default::default()
                }
            })
            .collect();
    }

    fn tower(&self, t: f64, locked: f64, tuned: f64) -> p25::Info {
        // a carrier of the simulator's on each band, so the waterfall shows it
        let (control, step) = if tuned < 800e6 { (770_268_750.0, 0.7e6) } else { (853_937_500.0, 0.5e6) };
        if locked < SEARCH_SECS {
            return p25::Info { state: "searching", now_secs: t + PAST_SECS, trying_hz: Some(control), ..Default::default() };
        }
        // the receiver's clock runs from `PAST_SECS` before the start
        let now = t + PAST_SECS;
        let call = |n: i64| {
            let i = SHARE[pick(n, SHARE.len())];
            let (group, encrypted, tdma) = GROUPS[i];
            p25::Call { group, source: 700_100 + pick(n + 9_000, 40) as u32, hz: control + step * (1 + i % 3) as f64, encrypted, tdma, emergency: false, at_secs: TOWER_CALLS.start(n) }
        };
        let (newest, on) = TOWER_CALLS.at(now);
        let first = ((now - PAST_SECS) / TOWER_CALLS.every).ceil() as i64;
        let mut groups: Vec<p25::Talkgroup> = Vec::new();
        for c in (first..=newest).map(call) {
            let minute = (((c.at_secs - (now - PAST_SECS)) / 60.0) as usize).min(p25::WINDOW_MIN - 1);
            let g = match groups.iter().position(|g| g.group == c.group) {
                Some(i) => &mut groups[i],
                None => {
                    groups.push(p25::Talkgroup { group: c.group, calls: 0, last_secs: 0.0, hz: c.hz, source: 0, encrypted: c.encrypted, tdma: c.tdma, emergency: false, minutes: vec![0; p25::WINDOW_MIN] });
                    groups.last_mut().unwrap()
                }
            };
            g.calls += 1;
            (g.last_secs, g.source) = (c.at_secs, c.source);
            g.minutes[minute] += 1;
        }
        groups.sort_by(|a, b| b.calls.cmp(&a.calls).then(a.group.cmp(&b.group)));
        let playing = Some(call(newest)).filter(|c| on && !c.encrypted && !c.tdma && self.hold.is_none_or(|h| h == c.group) && !self.skip.contains(&c.group));
        p25::Info {
            state: if playing.is_some() { "voice" } else { "control" },
            now_secs: now,
            nac: Some(0x1D0),
            wacn: Some(0xBEE00),
            system: Some(0x1D0),
            rfss: Some(1),
            site: Some(4),
            control_hz: Some(control),
            messages_per_sec: 38.0,
            call: playing,
            groups,
            voice_errors_pct: 1.0,
            ..Default::default()
        }
    }

    fn slots(&self, f: &mut ft8::Info, now_ms: i64) {
        f.messages.clear();
        f.slots = 0;
        f.last_slot_ms = None;
        for d in &self.dials {
            let len = d.mode.slot_ms();
            // the last slot that is over; there were some before the start, so the map opens with stations on it
            let last = now_ms / len - 1;
            let first = (now_ms - ft8::KEEP_MS) / len + 1;
            f.slots += (now_ms / len - self.began_ms as i64 / len).max(1) as u64;
            f.last_slot_ms = f.last_slot_ms.max(Some(last * len));
            for slot in first..=last {
                f.messages.extend(sent(d, slot));
            }
        }
    }

    /// Everything on the air at `t` inside a capture.
    fn on_air(&self, center: f64, rate: f64, t: f64) -> Vec<Spot> {
        let mut out = Vec::new();
        let mut add = |hz: f64, width: f64, snr: f32, look: Look| {
            if (hz - center).abs() < rate * 0.48 {
                out.push(Spot { hz, width, snr, look });
            }
        };
        let now_ms = self.began_ms as i64 + (t * 1000.0) as i64;
        for d in &self.dials {
            let len = d.mode.slot_ms();
            // a transmission starts half a second into its slot and ends before the slot does
            let into = (now_ms % len) as f64 / 1000.0;
            if (0.5..len as f64 / 1000.0 * 0.85).contains(&into) {
                for m in sent(d, now_ms / len) {
                    add(d.hz + m.hz as f64, 50.0, 8.0 + m.score * 0.5, Look::Tone);
                }
            }
        }
        for (lo, hi, n, lower) in VOICES {
            for (id, dial) in spread(lo, hi, n) {
                if sending(id, t) {
                    add(dial + if lower { -1_500.0 } else { 1_500.0 }, 2_400.0, 16.0 + pick(id + 5, 22) as f32, Look::Voice);
                }
            }
        }
        let keyed = |id: i64| pick(id * 7_919 + (t / DIT_SECS) as i64, 5) < 3;
        for (lo, hi, n) in KEYS {
            for (id, hz) in spread(lo, hi, n) {
                if sending(id, t) && keyed(id) {
                    add(hz, 50.0, 14.0 + pick(id + 5, 20) as f32, Look::Tone);
                }
            }
        }
        // the station whose Morse the panel reads
        if let Some((tuned, _)) = self.morse_at.filter(|_| keyed(1)) {
            add(tuned + 700.0, 50.0, 30.0, Look::Tone);
        }
        for hz in CHANNELS {
            let id = (hz / 100.0) as i64;
            if sending(id, t) {
                add(hz, 9_000.0, 18.0 + pick(id + 5, 20) as f32, Look::Carrier);
            }
        }
        let near: Vec<f64> = self.outputs.iter().copied().filter(|hz| (hz - center).abs() < rate * 0.45).collect();
        if let Some((hz, snr)) = repeater_call(near.len(), t + 60.0).map(|(i, snr)| (near[i], snr)) {
            add(hz, 11_000.0, snr, Look::Carrier);
        }
        out
    }

    /// Draws them into spectrum rows (dB per bin), before anything looks for signals in them.
    pub fn paint(&mut self, rows: &mut [Vec<f32>], center: f64, rate: f64, floor_db: f32) {
        let spots = self.on_air(center, rate, self.began.elapsed().as_secs_f64());
        for row in rows {
            self.rows += 1;
            let bin = rate / row.len() as f64;
            for s in &spots {
                let mid = ((s.hz - center + rate / 2.0) / bin).round() as i64;
                let half = (s.width / 2.0 / bin).round() as i64;
                // a syllable lasts about five rows; between them a voice on one sideband is gone
                let loud = if s.look == Look::Voice { pick(mid * 31 + self.rows / 5, 100) as f32 / 100.0 } else { 1.0 };
                for i in -half..=half {
                    let Some(v) = usize::try_from(mid + i).ok().and_then(|k| row.get_mut(k)) else { continue };
                    let ragged = pick((mid + i) * 104_729 + self.rows, 100) as f32 / 100.0 * RAGGED_DB;
                    // a carrier is strongest in its middle
                    let slope = if s.look == Look::Carrier { 14.0 * i.abs() as f32 / (half + 1) as f32 } else { 0.0 };
                    *v = v.max(floor_db + s.snr * loud - ragged - slope);
                }
            }
        }
    }

    /// A painted signal is on this frequency, or was a moment ago. It has no sound, so what the receiver makes of the
    /// bare noise there must not reach the speaker.
    pub fn silent(&self, tuned: f64, rate: f64) -> bool {
        let t = self.began.elapsed().as_secs_f64();
        [t, t - TAIL_SECS / 2.0, t - TAIL_SECS].into_iter().any(|t| t >= 0.0 && self.on_air(tuned, rate, t).iter().any(|s| (s.hz - tuned).abs() < SILENT_HZ))
    }
}

/// How near the tuned frequency a painted signal opens the squelch.
const SILENT_HZ: f64 = 10_000.0;

/// What is sent to one dial in one slot; its messages can be read once the slot is over.
fn sent(d: &ft8::Dial, slot: i64) -> impl Iterator<Item = ft8::Message> + '_ {
    (0..5).map(move |k| {
        // two dials of one band must not carry the same words at the same moment
        let seed = d.hz as i64 * 1_000_003 + slot * 8 + k;
        let at = pick(seed, HAMS.len());
        let (from, grid) = HAMS[at];
        let to = HAMS[(at + 1 + pick(seed + 77, HAMS.len() - 1)) % HAMS.len()].0;
        ft8::Message {
            mode: d.mode,
            slot_ms: slot * d.mode.slot_ms(),
            dial_hz: d.hz,
            // a lane each, so no two sit on one tone
            hz: 350.0 + 480.0 * k as f32 + pick(seed + 11, 400) as f32,
            dt: 0.4 + pick(seed + 22, 4) as f32 / 10.0,
            score: 12.0 + pick(seed + 33, 30) as f32,
            text: match pick(seed + 44, 5) {
                0 | 1 => format!("CQ {from} {grid}"),
                2 => format!("{to} {from} {grid}"),
                3 => format!("{to} {from} -{:02}", 3 + pick(seed + 55, 18)),
                _ => format!("{to} {from} RR73"),
            },
        }
    })
}

/// Which of `n` repeaters carries a call at `now` on their clock, and how strong it is.
fn repeater_call(n: usize, now: f64) -> Option<(usize, f32)> {
    let (call, on) = REPEATER_CALLS.at(now);
    (on && n > 0).then(|| (pick(call, n), 18.0 + pick(call, 18) as f32))
}

/// The simulator's ships, all of them named from the start, sailing out and back. Their radio signal repeats every two
/// minutes, so decoded they would jump, and names would take half a minute.
fn sail(t: f64, began_ms: u64) -> Vec<ais::Ship> {
    let (own, others) = ais::sim_ships();
    let said = |x: &str| (!x.is_empty()).then(|| x.to_uppercase());
    let ship = |(i, s): (usize, &ais::SimShip)| {
        let nm = if s.ship_type == 40 { FERRY_NM } else { SHIP_NM };
        // a moored ship reports every 3 minutes, the others every 10 seconds, each at its own moment
        let every = if s.speed == 0.0 { 180.0 } else { 10.0 };
        let heard = t - (t + i as f64 * 1.3) % every;
        let gone = s.speed as f64 * (heard + PAST_SECS) / 3600.0 % (2.0 * nm);
        let back = gone > nm;
        let at = ahead((s.lat, s.lon), s.course as f64, if back { 2.0 * nm - gone } else { gone });
        let course = (s.course + if back { 180.0 } else { 0.0 }) % 360.0;
        let ms = (began_ms as f64 + heard * 1000.0) as u64;
        let named = !s.anonymous;
        ais::Ship {
            mmsi: s.mmsi,
            name: said(s.name),
            callsign: said(s.callsign),
            ship_type: named.then_some(s.ship_type),
            length_m: named.then_some(s.length_m),
            beam_m: named.then_some(s.beam_m),
            destination: said(s.destination),
            eta: None,
            draught: None,
            status: (!s.class_b).then_some(s.status),
            lat: Some(at.0),
            lon: Some(at.1),
            speed: Some(s.speed),
            course: (s.speed > 0.0).then_some(course),
            heading: (s.speed > 0.0).then_some(course as u16),
            class_b: s.class_b,
            first_ms: began_ms - PAST_SECS as u64 * 1000,
            last_ms: ms,
            pos_ms: ms,
            messages: ((heard + PAST_SECS) / every) as u32,
            // the ship you are on is by far the loudest
            power_db: if i == 0 { -12.0 } else { -28.0 - i as f32 },
            channel: if i % 2 == 0 { 'A' } else { 'B' },
            away_ms: 0,
        }
    };
    let mut ships: Vec<_> = std::iter::once(&own).chain(&others).enumerate().map(ship).collect();
    ships.sort_by(|a, b| b.last_ms.cmp(&a.last_ms).then(a.mmsi.cmp(&b.mmsi)));
    ships
}

/// Two calls, half a beat apart; the second slot is private now and then encrypted.
fn two_slots(t: f64) -> dmr::Info {
    let call = |slot: u8, n: i64, late: f64, now: f64| {
        let start = DMR_CALLS.start(n) + late;
        let group = slot == 1;
        dmr::Call {
            slot,
            group,
            dst: Some(if group { 3100 + pick(n, 4) as u32 } else { 9_990_001 }),
            src: Some(9_990_100 + pick(n + 50, 30) as u32),
            emergency: false,
            encrypted: slot == 2 && n % 3 == 0,
            start_secs: start,
            last_secs: now.min(start + DMR_CALLS.lasts),
            frames: ((now.min(start + DMR_CALLS.lasts) - start) * 50.0) as u32,
            bad_frames: 0,
        }
    };
    let now = t + 2.0 * DMR_CALLS.every;
    let half = DMR_CALLS.every / 2.0;
    let mut d = dmr::Info { now_secs: now, heard: true, source: Some("repeater"), colour_code: Some(1), bursts_per_sec: 33.0, ..Default::default() };
    for (i, late) in [0.0, half].into_iter().enumerate() {
        let (n, on) = DMR_CALLS.at(now - late);
        let slot = i as u8 + 1;
        d.slots[i].calls = n as u32;
        let c = call(slot, n, late, now);
        if on {
            d.slots[i].playing = !c.encrypted;
            d.slots[i].call = Some(c);
        } else {
            d.recent.push(c);
        }
        d.recent.extend((0..n).rev().take(5).map(|n| call(slot, n, late, now)));
        d.encrypted_calls += if slot == 2 { (n / 3 + 1) as u32 } else { 0 };
    }
    d.recent.sort_by(|a, b| b.last_secs.total_cmp(&a.last_secs));
    d
}

/// One repeater after another carries a call; a held one is the only one that plays.
fn repeaters(r: &mut crate::repscan::Info, signals: &mut Vec<Detected>, t: f64) {
    let now = t + 60.0;
    r.now_secs = now;
    r.playing = r.hold;
    let near: Vec<usize> = (0..r.channels.len()).filter(|&i| r.channels[i].heard).collect();
    for c in &mut r.channels {
        c.on_air = false;
        c.last_on_secs = None;
        if c.dmr.is_some() {
            c.dmr = Some(dmr::Info { now_secs: now, ..Default::default() });
        }
    }
    if near.is_empty() {
        return;
    }
    let (newest, on) = REPEATER_CALLS.at(now);
    // oldest first, so the newest call on a repeater stands
    for n in 0..=newest {
        let c = &mut r.channels[near[pick(n, near.len())]];
        let live = on && n == newest;
        c.last_on_secs = Some(if live { now } else { REPEATER_CALLS.start(n) + REPEATER_CALLS.lasts });
        if !live {
            continue;
        }
        c.on_air = c.dmr.is_none();
        if c.dmr.is_some() {
            let mut d = two_slots(DMR_CALLS.start(n));
            d.slots[1] = Default::default();
            c.dmr = Some(d);
        }
        if r.hold.is_none() {
            r.playing = Some(c.hz);
        }
        signals.retain(|s| (s.hz - c.hz).abs() > 10_000.0);
        let snr_db = repeater_call(near.len(), now).map_or(0.0, |x| x.1);
        signals.push(Detected { hz: c.hz, width_hz: 11_000.0, snr_db, hd: None });
    }
    signals.sort_by(|a, b| a.hz.total_cmp(&b.hz));
}

fn morse(since: f64) -> cw::Info {
    let count = (since * MORSE_CPS) as usize;
    let from = count.saturating_sub(cw::KEEP_CHARS);
    let text = MORSE.chars().cycle().skip(from % MORSE.len()).take(count - from).collect();
    cw::Info { text, count: count as u64, pitch_hz: 700.0, wpm: 18.0, tone: true }
}

/// What the tuned FM station says about itself, on RDS and, when asked for, on HD Radio.
fn station(s: &mut Status) {
    let Some(&(mhz, name, kind, title, artist)) = STATIONS.iter().find(|x| (x.0 * 1e6 - s.tuned_hz).abs() < 50e3) else { return };
    let said = |x: &str| (!x.is_empty()).then(|| x.to_string());
    let line = if title.is_empty() { "Demo mode: nothing here is on the air".to_string() } else { format!("{title} - {artist}") };
    s.rds = Some(rds::Info { ps: Some(name.into()), radiotext: Some(line), pty: Some(kind.into()), title: said(title), artist: said(artist), ..Default::default() });
    // two of them send HD Radio
    if mhz != 101.1 && mhz != 100.3 {
        return;
    }
    s.hd_sidebands = true;
    if let Some(h) = &mut s.hd {
        let second = h.program == 1;
        h.error = None;
        h.programs = vec![0, 1];
        (h.synced, h.digital) = (true, true);
        h.name = Some(name.into());
        h.slogan = Some(if second { "Deep cuts" } else { "The sound of no signal" }.into());
        h.title = Some(if second { "Second Channel" } else { title }.into());
        h.artist = Some(if second { "Carrier Wave" } else { artist }.into());
        (h.mer_db, h.ber) = (Some(11.0), Some(0.001));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::SAMPLE_RATE;

    fn km(a: (f64, f64), b: (f64, f64)) -> f64 {
        let (dy, dx) = ((a.0 - b.0) * NM_PER_DEG, (a.1 - b.1) * NM_PER_DEG * a.0.to_radians().cos());
        dy.hypot(dx) * 1.852
    }

    /// A status with nothing switched on.
    fn status(tuned_hz: f64, mode: Mode) -> Status {
        Status {
            device: String::new(), simulated: true, place: None, error: None, sample_rate: SAMPLE_RATE, center_hz: tuned_hz, tuned_hz, mode, playing: true, gains: vec![],
            direct: false, floor_db: 0.0, channel_snr_db: 0.0, squelch_db: None, squelch_open: true, rds: None, sondes: vec![], decoding_hz: vec![], adsb: None,
            signals: vec![], hd_sidebands: false, hd: None, hd_images: None, p25: None, dmr: None, repeaters: None, look: None, acars: None, meters: None,
            ships: None, aprs: None, ft8: None, cw: None, ppm: 0, crystal: None, play: None,
        }
    }

    #[test]
    fn only_what_was_asked_for_is_filled() {
        let mut s = status(98e6, Mode::Nfm);
        Demo::new().fill_at(&mut s, 30.0);
        assert!(s.place.is_some());
        assert!(s.adsb.is_none() && s.acars.is_none() && s.p25.is_none() && s.dmr.is_none() && s.ft8.is_none() && s.cw.is_none() && s.rds.is_none() && s.signals.is_empty());
    }

    #[test]
    fn planes_fly_smoothly_and_each_has_its_own_address() {
        let list = |t: f64| FLIGHTS.iter().enumerate().map(|(i, f)| f.aircraft(i, t)).collect::<Vec<_>>();
        let mut was = list(0.0);
        for s in 1..7_200 {
            let now = list(s as f64);
            let mut names: Vec<_> = now.iter().map(|a| a.icao.clone()).collect();
            names.sort();
            names.dedup();
            assert_eq!(names.len(), FLIGHTS.len());
            for (a, b) in was.iter().zip(&now) {
                assert!(plane_type(&b.icao).is_some());
                assert!(b.alt_ft.unwrap() >= 0);
                let at = (b.lat.unwrap(), b.lon.unwrap());
                assert!(km(PLACE, at) < 330.0, "{b:?} is out of range");
                if a.icao == b.icao {
                    let moved = km((a.lat.unwrap(), a.lon.unwrap()), at) / 1.852 * 3600.0;
                    assert!((moved - b.speed_kt.unwrap() as f64).abs() < 0.05 * moved, "{b:?} moved at {moved} kt");
                }
            }
            was = now;
        }
        assert_eq!(plane_type("a05dba"), None);
    }

    #[test]
    fn the_tower_is_searched_for_then_heard_and_obeys_a_hold() {
        let mut d = Demo::new();
        let tower = |d: &mut Demo, t: f64| {
            let mut s = status(852.5e6, Mode::P25);
            s.p25 = Some(Default::default());
            d.fill_at(&mut s, t);
            s.p25.unwrap()
        };
        assert_eq!(tower(&mut d, 1.0).state, "searching");
        let seen: Vec<_> = (6..600).map(|t| tower(&mut d, t as f64)).collect();
        assert!(seen.iter().any(|p| p.state == "voice") && seen.iter().any(|p| p.state == "control"));
        assert!(seen.iter().all(|p| p.groups.len() >= 4 && p.groups.iter().all(|g| g.calls == g.minutes.iter().map(|&m| m as u32).sum::<u32>() && g.last_secs <= p.now_secs)));
        assert!(seen.iter().filter_map(|p| p.call.as_ref()).all(|c| !c.encrypted && !c.tdma));
        d.picks(Some(1205), &[]);
        let held: Vec<_> = (600..1200).filter_map(|t| tower(&mut d, t as f64).call).collect();
        assert!(!held.is_empty() && held.iter().all(|c| c.group == 1205));
    }

    #[test]
    fn ft8_slots_are_over_and_no_message_comes_twice() {
        let mut d = Demo::new();
        d.dials(&[ft8::Dial { hz: 14_074_000.0, mode: ft8::Protocol::Ft8 }]);
        let mut s = status(14.074e6, Mode::Usb);
        s.ft8 = Some(Default::default());
        d.fill_at(&mut s, 40.0);
        let now = d.began_ms as i64 + 40_000;
        let f = s.ft8.unwrap();
        assert!(f.messages.len() >= 30);
        assert!(f.messages.iter().all(|m| m.slot_ms + 15_000 <= now && m.slot_ms > now - ft8::KEEP_MS));
        let mut keys: Vec<_> = f.messages.iter().map(|m| (m.slot_ms, m.hz as i32)).collect();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), f.messages.len());
    }

    #[test]
    fn a_message_keeps_its_words_and_time() {
        let d = Demo::new();
        let mut a = acars::Info { channels: vec![], messages: vec![], heard: 0 };
        d.messages(&mut a, 20.0);
        let first = a.messages.last().unwrap().clone();
        d.messages(&mut a, 28.0);
        assert_eq!(a.messages[0], first);
        assert_eq!(a.messages.len(), 2);
    }

    #[test]
    fn one_repeater_talks_at_a_time_and_a_hold_plays_only_that_one() {
        let info = |hold| crate::repscan::Info {
            now_secs: 0.0,
            playing: None,
            hold,
            channels: [146.64e6, 146.88e6, 147.15e6].map(|hz| crate::repscan::RepeaterState { hz, dmr: None, on_air: false, heard: hz < 147e6, last_on_secs: None }).to_vec(),
        };
        let mut talked = 0;
        for t in 0..120 {
            let (mut r, mut signals) = (info(None), vec![]);
            repeaters(&mut r, &mut signals, t as f64);
            let on: Vec<f64> = r.channels.iter().filter(|c| c.on_air).map(|c| c.hz).collect();
            assert!(on.len() < 2 && r.playing == on.first().copied() && signals.len() == on.len());
            assert!(!r.channels[2].on_air && r.channels[2].last_on_secs.is_none(), "one outside the capture was heard");
            talked += on.len();
            let mut held = info(Some(146.64e6));
            repeaters(&mut held, &mut vec![], t as f64);
            assert_eq!(held.playing, Some(146.64e6));
        }
        assert!(talked > 60);
    }

    #[test]
    fn dmr_calls_do_not_run_ahead_of_the_clock() {
        for t in 0..200 {
            let d = two_slots(t as f64);
            assert!(d.recent.iter().all(|c| c.start_secs >= 0.0 && c.start_secs <= c.last_secs && c.last_secs <= d.now_secs));
            assert!(d.recent.windows(2).all(|w| w[0].last_secs >= w[1].last_secs));
        }
    }

    #[test]
    fn ships_move_no_faster_than_they_say() {
        let began = 1_800_000_000_000;
        let mut was = sail(0.0, began);
        for t in 1..7_200 {
            let now = sail(t as f64, began);
            assert_eq!(now.len(), 8);
            for a in &now {
                assert!(a.pos_ms <= began + t * 1000);
                let b = was.iter().find(|b| b.mmsi == a.mmsi).unwrap();
                let moved = km((a.lat.unwrap(), a.lon.unwrap()), (b.lat.unwrap(), b.lon.unwrap())) / 1.852;
                assert!(moved <= a.speed.unwrap() as f64 * 10.5 / 3600.0, "{a:?} moved {moved} nm");
            }
            was = now;
        }
    }

    #[test]
    fn painted_signals_come_and_go_and_stay_in_the_capture() {
        let mut d = Demo::new();
        d.dials(&[ft8::Dial { hz: 14_074_000.0, mode: ft8::Protocol::Ft8 }]);
        for center in [3.75e6, 7.15e6, 14.175e6, 146.0e6] {
            let counts: Vec<usize> = (0..300).map(|t| d.on_air(center, 2.4e6, t as f64).len()).collect();
            assert!(counts.iter().max() > counts.iter().min(), "nothing changes at {center}: {counts:?}");
            assert!(counts.iter().filter(|&&n| n > 0).count() > 200, "mostly empty at {center}");
        }
        assert!(d.on_air(60e6, 2.4e6, 10.0).is_empty());
        let mut rows = vec![vec![-60.0f32; 2048]; 40];
        d.paint(&mut rows, 14.175e6, 2.4e6, -60.0);
        assert!(rows.iter().flatten().all(|v| (-60.0..0.0).contains(v)));
        assert!(rows[0].iter().filter(|v| **v > -52.0).count() < 200, "the band is full");
    }

    #[test]
    fn the_repeater_that_plays_is_the_one_on_the_waterfall() {
        let mut d = Demo::new();
        d.outputs = vec![146.64e6, 146.88e6, 147.15e6];
        for t in 0..60 {
            let mut r = crate::repscan::Info { now_secs: 0.0, playing: None, hold: None, channels: d.outputs.iter().map(|&hz| crate::repscan::RepeaterState { hz, dmr: None, on_air: false, heard: true, last_on_secs: None }).collect() };
            repeaters(&mut r, &mut vec![], t as f64);
            let painted: Vec<f64> = d.on_air(146.9e6, 2.4e6, t as f64).iter().filter(|s| s.width == 11_000.0).map(|s| s.hz).collect();
            assert_eq!(painted, r.playing.into_iter().collect::<Vec<_>>());
        }
    }

    #[test]
    fn morse_only_adds_to_what_was_read() {
        let (a, b) = (morse(20.0), morse(24.0));
        assert!(b.text.starts_with(&a.text) && b.count > a.count);
        assert_eq!(morse(5_000.0).text.len(), cw::KEEP_CHARS);
    }
}
