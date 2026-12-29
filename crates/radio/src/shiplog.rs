//! What ships were heard, kept across runs: a ship as it stood, one JSON line at most a minute apart per ship, one
//! file per UTC day in `~/.local/state/squelch/ships/` (macOS: `~/Library/Application Support/squelch/ships/`). Day files, their names and pruning are the aircraft log's.

use crate::airlog::{day_name, days, open_day, prune};
use crate::ais::{Known, Ship};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::thread::JoinHandle;

const KEEP_DAYS: u64 = 365;
const MAX_BYTES: u64 = 200_000_000;
/// A ship is written again after this long, or at once when what it says about itself changes.
pub const EVERY_MS: u64 = 60_000;
/// How far back names are read from: a radio identity can move to another ship.
const KNOWN_DAYS: u64 = 30;

pub fn dir() -> Option<PathBuf> {
    crate::airlog::log_dir("ships")
}

#[derive(Serialize, Deserialize)]
struct Line {
    t: u64,
    #[serde(flatten)]
    ship: Ship,
}

pub struct Writer {
    tx: Option<Sender<Job>>,
    thread: Option<JoinHandle<()>>,
    /// When each ship was last written, and its name, type and destination then.
    last: HashMap<u32, (u64, (Option<String>, Option<u8>, Option<String>))>,
}

enum Job {
    Ship(u64, Ship),
    /// Every message heard, as NMEA lines, for the day's `.nmea` file: a few kB to tens of MB a day, never pruned.
    Nmea(u64, Vec<String>),
}

impl Writer {
    pub fn start(dir: PathBuf) -> Writer {
        let (tx, rx) = channel::<Job>();
        let thread = std::thread::Builder::new()
            .name("shiplog".into())
            .spawn(move || {
                let (mut day, mut out) = (String::new(), None);
                let (mut nmea_day, mut nmea_out) = (String::new(), None);
                while let Ok(first) = rx.recv() {
                    let mut next = Some(first);
                    while let Some(job) = next.take() {
                        match job {
                            Job::Ship(t, ship) => {
                                let name = day_name(t);
                                if name != day || out.is_none() {
                                    prune(&dir, KEEP_DAYS, MAX_BYTES, t);
                                    out = open_day(&dir, &name);
                                    day = name;
                                }
                                if let (Some(o), Ok(s)) = (&mut out, serde_json::to_string(&Line { t, ship })) {
                                    let _ = writeln!(o, "{s}");
                                }
                            }
                            Job::Nmea(t, lines) => {
                                let name = day_name(t);
                                if name != nmea_day || nmea_out.is_none() {
                                    nmea_out = open_nmea(&dir, &name);
                                    nmea_day = name;
                                }
                                if let Some(o) = &mut nmea_out {
                                    for l in lines {
                                        let _ = writeln!(o, "{l}");
                                    }
                                }
                            }
                        }
                        next = rx.try_recv().ok();
                    }
                    for o in [&mut out, &mut nmea_out].into_iter().flatten() {
                        let _ = o.flush();
                    }
                }
            })
            .ok();
        Writer { tx: Some(tx), thread, last: HashMap::new() }
    }

    /// NMEA lines heard by `now`, appended to the day's `.nmea` file.
    pub fn nmea(&mut self, now: u64, lines: Vec<String>) {
        if let (Some(t), false) = (&self.tx, lines.is_empty()) {
            let _ = t.send(Job::Nmea(now, lines));
        }
    }

    /// A ship as it stands at `now`; written only if a minute has passed or what it says about itself changed.
    pub fn offer(&mut self, now: u64, ship: Ship) {
        let says = (ship.name.clone(), ship.ship_type, ship.destination.clone());
        if let Some((at, before)) = self.last.get(&ship.mmsi) {
            if now.saturating_sub(*at) < EVERY_MS && *before == says {
                return;
            }
        }
        self.last.insert(ship.mmsi, (now, says));
        self.last.retain(|_, (at, _)| now.saturating_sub(*at) < 24 * 3_600_000);
        if let Some(t) = &self.tx {
            let _ = t.send(Job::Ship(now, ship));
        }
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        self.tx = None;
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

fn open_nmea(dir: &Path, day: &str) -> Option<std::io::BufWriter<File>> {
    std::fs::create_dir_all(dir).ok()?;
    std::fs::OpenOptions::new().create(true).append(true).open(dir.join(format!("{day}.nmea"))).ok().map(std::io::BufWriter::new)
}

/// One ship on one day.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Seen {
    pub mmsi: u32,
    pub name: Option<String>,
    pub callsign: Option<String>,
    pub ship_type: Option<u8>,
    pub length_m: Option<u16>,
    pub destination: Option<String>,
    pub class_b: bool,
    pub first_ms: u64,
    pub last_ms: u64,
    /// Where it was last heard.
    pub lat: Option<f64>,
    pub lon: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Day {
    /// "2026-12-17", UTC.
    pub day: String,
    /// First heard first.
    pub ships: Vec<Seen>,
}

/// The ships heard each day since `since_ms`, newest day first; a line that does not parse is skipped.
pub fn heard(dir: &Path, since_ms: u64) -> Vec<Day> {
    let first = day_name(since_ms);
    let mut out = Vec::new();
    for (day, path, _) in days(dir) {
        if day < first {
            continue;
        }
        let Ok(f) = File::open(&path) else { continue };
        let mut ships: HashMap<u32, Seen> = HashMap::new();
        for l in BufReader::new(f).lines().map_while(Result::ok) {
            let Ok(Line { t, ship: s }) = serde_json::from_str::<Line>(&l) else { continue };
            if t < since_ms {
                continue;
            }
            let e = ships.entry(s.mmsi).or_insert_with(|| Seen { mmsi: s.mmsi, first_ms: t, ..Default::default() });
            e.last_ms = t;
            e.class_b |= s.class_b;
            macro_rules! take {
                ($($f:ident),*) => { $(if s.$f.is_some() { e.$f = s.$f.clone(); })* };
            }
            take!(name, callsign, ship_type, length_m, destination, lat, lon);
        }
        let mut ships: Vec<Seen> = ships.into_values().collect();
        ships.sort_by_key(|s| (s.first_ms, s.mmsi));
        if !ships.is_empty() {
            out.push(Day { day, ships });
        }
    }
    out.reverse();
    out
}

/// What each ship heard in the last `KNOWN_DAYS` said about itself, the newest word last.
pub fn known(dir: &Path, now: u64) -> HashMap<u32, Known> {
    let first = day_name(now.saturating_sub(KNOWN_DAYS * 86_400_000));
    let mut out: HashMap<u32, Known> = HashMap::new();
    for (_, path, _) in days(dir).into_iter().filter(|(day, _, _)| *day >= first) {
        let Ok(f) = File::open(&path) else { continue };
        for l in BufReader::new(f).lines().map_while(Result::ok) {
            if let Ok(Line { ship, .. }) = serde_json::from_str::<Line>(&l) {
                out.entry(ship.mmsi).or_default().learn(&ship);
            }
        }
    }
    out
}

/// One place a ship was at; the page's `TrackPoint`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Place {
    pub t: u64,
    pub la: f64,
    pub lo: f64,
}

/// Under this a ship is not going anywhere (`MIN_MOVING_KN` on the page).
const MIN_MOVING_KN: f32 = 0.5;

/// Where each ship under way was since `since_ms`, oldest first, for the wakes on the map.
pub fn tracks(dir: &Path, since_ms: u64) -> HashMap<u32, Vec<Place>> {
    let first = day_name(since_ms);
    let mut out: HashMap<u32, Vec<Place>> = HashMap::new();
    for (day, path, _) in days(dir) {
        if day < first {
            continue;
        }
        let Ok(f) = File::open(&path) else { continue };
        for l in BufReader::new(f).lines().map_while(Result::ok) {
            let Ok(Line { ship: s, .. }) = serde_json::from_str::<Line>(&l) else { continue };
            let (Some(la), Some(lo)) = (s.lat, s.lon) else { continue };
            // a line is written for a new name too, with the place as it was
            if s.pos_ms < since_ms || s.speed.is_none_or(|v| v < MIN_MOVING_KN) || out.get(&s.mmsi).and_then(|p| p.last()).is_some_and(|p| p.t >= s.pos_ms) {
                continue;
            }
            out.entry(s.mmsi).or_default().push(Place { t: s.pos_ms, la, lo });
        }
    }
    out
}

/// A ship as it was when it last sent its position, not longer ago than `since_ms`.
pub fn last_placed(dir: &Path, mmsi: u32, since_ms: u64) -> Option<Ship> {
    let first = day_name(since_ms);
    for (_, path, _) in days(dir).into_iter().rev().take_while(|(day, _, _)| *day >= first) {
        let Ok(f) = File::open(&path) else { continue };
        let last = BufReader::new(f)
            .lines()
            .map_while(Result::ok)
            .filter_map(|l| serde_json::from_str::<Line>(&l).ok())
            .map(|l| l.ship)
            .filter(|s| s.mmsi == mmsi && s.lat.is_some() && s.lon.is_some() && s.pos_ms >= since_ms)
            .last();
        if last.is_some() {
            return last;
        }
    }
    None
}

/// `known` on a thread of its own, so the radio does not wait for the disk.
pub fn read_known(dir: PathBuf, now: u64) -> Receiver<HashMap<u32, Known>> {
    let (tx, rx) = channel();
    let _ = std::thread::Builder::new().name("shipnames".into()).spawn(move || tx.send(known(&dir, now)));
    rx
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: u64 = 1_797_000_000_000;

    fn ship(mmsi: u32, name: Option<&str>, lat: f64) -> Ship {
        Ship { mmsi, name: name.map(Into::into), lat: Some(lat), lon: Some(-86.9), ..Default::default() }
    }

    #[test]
    fn tracks_are_the_places_of_ships_under_way() {
        let d = std::env::temp_dir().join(format!("squelch-shiptracks-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let at = |mmsi, t, lat, speed| Ship { speed: Some(speed), pos_ms: t, ..ship(mmsi, None, lat) };
        {
            let mut w = Writer::start(d.clone());
            w.offer(T0, at(1, T0, 20.0, 12.0));
            w.offer(T0 + 60_000, at(1, T0 + 60_000, 20.1, 12.0));
            // written again, the place no newer
            w.offer(T0 + 120_000, at(1, T0 + 60_000, 20.1, 12.0));
            w.offer(T0 + 180_000, at(1, T0 + 180_000, 20.2, 12.0));
            w.offer(T0 + 180_000, at(2, T0 + 180_000, 20.5, 0.1));
        }
        let t = tracks(&d, T0 + 1);
        assert_eq!(t.len(), 1);
        assert_eq!(t[&1].iter().map(|p| (p.t - T0, p.la)).collect::<Vec<_>>(), [(60_000, 20.1), (180_000, 20.2)]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_last_place_is_the_newest_one_sent() {
        let d = std::env::temp_dir().join(format!("squelch-shiplast-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        const DAY: u64 = 86_400_000;
        {
            let mut w = Writer::start(d.clone());
            w.offer(T0, Ship { pos_ms: T0, ..ship(1, None, 20.0) });
            w.offer(T0 + 60_000, Ship { pos_ms: T0 + 60_000, ..ship(1, None, 20.1) });
            w.offer(T0 + 60_000, Ship { pos_ms: T0 + 60_000, ..ship(2, None, 30.0) });
            // the next day it has sent its name only
            w.offer(T0 + DAY, Ship { mmsi: 1, name: Some("A".into()), ..Default::default() });
        }
        let last = |mmsi, since| last_placed(&d, mmsi, since).map(|s| (s.pos_ms - T0, s.lat.unwrap()));
        assert_eq!(last(1, T0), Some((60_000, 20.1)));
        assert_eq!(last(1, T0 + 60_001), None);
        assert_eq!(last(3, T0), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_minute_apart_unless_it_changes_and_folded_per_day() {
        let d = std::env::temp_dir().join(format!("squelch-shiplog-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        {
            let mut w = Writer::start(d.clone());
            w.offer(T0, ship(1, None, 20.0));
            w.offer(T0 + 10_000, ship(1, None, 20.1));
            w.offer(T0 + 20_000, ship(1, Some("CORAL TIDE"), 20.2));
            w.offer(T0 + 30_000, ship(2, None, 20.5));
            w.offer(T0 + 90_000, ship(1, Some("CORAL TIDE"), 20.3));
            // the next day
            w.offer(T0 + 86_400_000, ship(2, Some("DON CHEPE"), 20.6));
        }
        let days = heard(&d, T0 - 1);
        assert_eq!(days.len(), 2);
        assert_eq!(days[0].ships, vec![Seen { mmsi: 2, name: Some("DON CHEPE".into()), first_ms: T0 + 86_400_000, last_ms: T0 + 86_400_000, lat: Some(20.6), lon: Some(-86.9), ..Default::default() }]);
        let one = &days[1].ships[0];
        assert_eq!((one.mmsi, one.name.as_deref(), one.first_ms, one.last_ms, one.lat), (1, Some("CORAL TIDE"), T0, T0 + 90_000, Some(20.3)));
        assert_eq!(days[1].ships[1].mmsi, 2);
        let lines = std::fs::read_to_string(d.join(format!("{}.jsonl", day_name(T0)))).unwrap();
        assert_eq!(lines.lines().count(), 4, "{lines}");
        let names = |now| {
            let k = known(&d, now);
            (k.get(&1).and_then(|k| k.name.clone()), k.get(&2).and_then(|k| k.name.clone()))
        };
        assert_eq!(names(T0 + 2 * 86_400_000), (Some("CORAL TIDE".into()), Some("DON CHEPE".into())));
        assert_eq!(names(T0 + (KNOWN_DAYS + 1) * 86_400_000), (None, Some("DON CHEPE".into())));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn what_was_heard_goes_to_the_days_nmea_file_and_not_the_list() {
        let d = std::env::temp_dir().join(format!("squelch-shiplog-nmea-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        {
            let mut w = Writer::start(d.clone());
            w.nmea(T0, vec!["!AIVDM,1,1,,A,one,0*00".into(), "!AIVDM,1,1,,B,two,0*00".into()]);
            w.nmea(T0 + 1000, Vec::new());
            w.nmea(T0 + 86_400_000, vec!["!AIVDM,1,1,,A,three,0*00".into()]);
        }
        let read = |t| std::fs::read_to_string(d.join(format!("{}.nmea", day_name(t)))).unwrap();
        assert_eq!(read(T0).lines().collect::<Vec<_>>(), ["!AIVDM,1,1,,A,one,0*00", "!AIVDM,1,1,,B,two,0*00"]);
        assert_eq!(read(T0 + 86_400_000).lines().count(), 1);
        assert!(heard(&d, T0 - 1).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
