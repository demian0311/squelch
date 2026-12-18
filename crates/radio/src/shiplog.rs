//! What ships were heard, kept across runs: a ship as it stood, one JSON line at most a minute apart per ship, one
//! file per UTC day in `~/.local/state/squelch/ships/`. Day files, their names and pruning are the aircraft log's.

use crate::airlog::{day_name, days, open_day, prune};
use crate::ais::Ship;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::thread::JoinHandle;

const KEEP_DAYS: u64 = 365;
const MAX_BYTES: u64 = 200_000_000;
/// A ship is written again after this long, or at once when what it says about itself changes.
pub const EVERY_MS: u64 = 60_000;

pub fn dir() -> Option<PathBuf> {
    dirs::state_dir().or_else(dirs::cache_dir).map(|d| d.join("squelch").join("ships"))
}

#[derive(Serialize, Deserialize)]
struct Line {
    t: u64,
    #[serde(flatten)]
    ship: Ship,
}

pub struct Writer {
    tx: Option<Sender<(u64, Ship)>>,
    thread: Option<JoinHandle<()>>,
    /// When each ship was last written, and its name, type and destination then.
    last: HashMap<u32, (u64, (Option<String>, Option<u8>, Option<String>))>,
}

impl Writer {
    pub fn start(dir: PathBuf) -> Writer {
        let (tx, rx) = channel::<(u64, Ship)>();
        let thread = std::thread::Builder::new()
            .name("shiplog".into())
            .spawn(move || {
                let mut day = String::new();
                let mut out = None;
                while let Ok(first) = rx.recv() {
                    let mut next = Some(first);
                    while let Some((t, ship)) = next.take() {
                        let name = day_name(t);
                        if name != day || out.is_none() {
                            prune(&dir, KEEP_DAYS, MAX_BYTES, t);
                            out = open_day(&dir, &name);
                            day = name;
                        }
                        if let (Some(o), Ok(s)) = (&mut out, serde_json::to_string(&Line { t, ship })) {
                            let _ = writeln!(o, "{s}");
                        }
                        next = rx.try_recv().ok();
                    }
                    if let Some(o) = &mut out {
                        let _ = o.flush();
                    }
                }
            })
            .ok();
        Writer { tx: Some(tx), thread, last: HashMap::new() }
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
            let _ = t.send((now, ship));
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

#[cfg(test)]
mod tests {
    use super::*;

    const T0: u64 = 1_797_000_000_000;

    fn ship(mmsi: u32, name: Option<&str>, lat: f64) -> Ship {
        Ship { mmsi, name: name.map(Into::into), lat: Some(lat), lon: Some(-86.9), ..Default::default() }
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
        let _ = std::fs::remove_dir_all(&d);
    }
}
