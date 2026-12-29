//! Repeaters from Hearham (hearham.com), a community list with positions that needs no account. Its page says it is
//! "free to use in your application"; no licence is stated for the data, so each computer downloads its own copy and it
//! is never put in this repository or the app (issue "Repeaters: a list without an account" (#120)).
//! The user's own file wins where both list a repeater (`repeaters::combine`).

use crate::iss::place;
use crate::net::{self, Behind, Fail};
use crate::repeaters::{km_between, Repeater, SAME_KM};
use crate::terrain::write_atomic;
use anyhow::{bail, Context, Result};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

const LIST: &str = "https://hearham.com/api/repeaters/v1";
const REFRESH: Duration = Duration::from_secs(7 * 24 * 3600);
const RETRY: Duration = Duration::from_secs(2 * 3600);
/// Fewer repeaters than this is not the list (about 18,000 were kept on 2026-12-25).
const LEAST: usize = 5_000;

#[derive(Deserialize)]
struct Entry {
    id: u64,
    callsign: String,
    latitude: f64,
    longitude: f64,
    city: String,
    mode: String,
    /// The tone a user must send, or a DMR colour code ("CC1").
    encode: String,
    /// Hz, as is `offset`.
    frequency: u64,
    offset: i64,
    operational: u8,
}

/// In the state folder: at sea a lost list cannot be had again.
pub fn path() -> Option<PathBuf> {
    crate::harbour::kept("repeaters-hearham.json")
}

/// "Palermo, ME" → ("Palermo", Maine's FIPS code), and the looser "Spokane, WA USA", "Newport Ohio" and "Bangor, PA 18013".
/// The position tells the state of Georgia from the country.
fn split_state(city: &str, lon: f64) -> (&str, Option<&'static str>) {
    let city = city.trim();
    if (-60.0..140.0).contains(&lon) {
        return (city, None);
    }
    let end = |c: char| c.is_ascii_digit() || matches!(c, ' ' | '.' | ',');
    let s = city.trim_end_matches(end);
    let s = s.strip_suffix("USA").unwrap_or(s).trim_end_matches(end);
    let by_comma = s.rsplit_once(',').and_then(|(town, st)| Some((town, place::state_id(st)?)));
    // without a comma: the last word or two, a code only in capitals ("Rock in" is not in Indiana)
    let by_word = || {
        s.rmatch_indices(' ').take(2).find_map(|(i, _)| {
            let st = &s[i + 1..];
            let code = st.len() > 2 || st.bytes().all(|b| b.is_ascii_uppercase());
            Some((&s[..i], place::state_id(st).filter(|_| code)?))
        })
    };
    match by_comma.or_else(by_word) {
        Some((town, id)) => (town.trim_end_matches([' ', ',']), Some(id)),
        None => (city, None),
    }
}

/// As `Repeater::tone`; a colour code or a zero is no tone.
fn tone(s: &str) -> String {
    let s = s.trim();
    match s.parse::<f64>() {
        Ok(hz) if (60.0..260.0).contains(&hz) => format!("{hz:.1}"),
        _ if s.len() == 4 && s.starts_with('D') && s[1..].bytes().all(|b| b.is_ascii_digit()) => s.into(),
        _ => String::new(),
    }
}

/// The modes, or None for one that carries no voice. The screens take a repeater listed under a digital mode to be
/// digital only, so one that also does FM is given no such mode.
fn modes(s: &str) -> Option<Vec<String>> {
    let s = s.trim().to_ascii_uppercase();
    if s == "AX25" || s == "ATV" || s == "TV" {
        return None;
    }
    let fm = s.contains("FM");
    let named = [("DMR", "DMR"), ("P25", "P25"), ("NXDN", "NXDN"), ("D-STAR", "D-STAR"), ("DSTAR", "D-STAR"), ("M17", "M17"), ("YSF", "Fusion")];
    Some(named.iter().filter(|(word, mode)| s.contains(word) && (!fm || *mode == "Fusion")).map(|(_, m)| m.to_string()).collect())
}

/// Working repeaters only: an entry without an offset is a node somebody has at home, not a repeater.
fn reduce(entries: Vec<Entry>) -> Vec<Repeater> {
    let mut out: Vec<Repeater> = vec![];
    let mut seen: HashMap<(String, u64), Vec<usize>> = HashMap::new();
    for e in entries {
        if e.operational == 0 || e.offset == 0 || (e.latitude == 0.0 && e.longitude == 0.0) {
            continue;
        }
        let Some(modes) = modes(&e.mode) else { continue };
        let call = e.callsign.trim().to_ascii_uppercase();
        let at = (e.latitude, e.longitude);
        let twins = seen.entry((call.clone(), e.frequency)).or_default();
        if let Some(&i) = twins.iter().find(|&&i| km_between((out[i].lat, out[i].lon), at) <= SAME_KM) {
            // listed twice, once as FM: it does FM too
            if modes.is_empty() {
                out[i].modes.retain(|m| m == "Fusion");
            }
            continue;
        }
        twins.push(out.len());
        let (town, state) = split_state(&e.city, e.longitude);
        out.push(Repeater {
            call,
            city: town.into(),
            mhz: e.frequency as f64 / 1e6,
            shift: if e.offset < 0 { "-" } else { "+" }.into(),
            tone: tone(&e.encode),
            lat: e.latitude,
            lon: e.longitude,
            modes,
            id: format!("{}-h{}", state.unwrap_or("hearham"), e.id),
            on_air: true,
        });
    }
    out
}

fn fetch(get: net::Get) -> Result<(), Fail> {
    let got = get(LIST, 600)?;
    let save = || -> Result<()> {
        let list = reduce(serde_json::from_slice(&got).context("not the repeater list")?);
        if list.len() < LEAST {
            bail!("not the repeater list: {} repeaters", list.len());
        }
        write_atomic(&path().context("no state directory")?, &serde_json::to_vec(&list)?)
    };
    save().map_err(|e| {
        eprintln!("Hearham's repeaters: {e:#}");
        Fail::Refused
    })
}

static FAILED: AtomicBool = AtomicBool::new(false);
static TRYING: Mutex<Option<Instant>> = Mutex::new(None);
/// A try that runs longer than this has reached the site: the list is on its way, which has taken minutes.
const REACHED: Duration = Duration::from_secs(8);

static LAST_TRY: Mutex<Option<Instant>> = Mutex::new(None);

fn age() -> Option<Duration> {
    let made = path()?.metadata().ok()?.modified().ok()?;
    Some(SystemTime::now().duration_since(made).unwrap_or_default())
}

/// One try. `last` is held through it, so there is only ever one.
fn attempt(last: &mut Option<Instant>, get: net::Get) -> Result<(), Fail> {
    *TRYING.lock().unwrap() = Some(Instant::now());
    let got = fetch(get);
    *TRYING.lock().unwrap() = None;
    *last = (got != Err(Fail::Away)).then(Instant::now);
    FAILED.store(got.is_err(), Ordering::Relaxed);
    got
}

/// In the background, downloads the list when there is none or it is over `REFRESH` old. With no network it is tried again
/// until there is one; a slow or failing site only every `RETRY`: the list is large. The old one keeps working.
pub fn refresh() {
    static BEHIND: Behind = Behind::new();
    BEHIND.run(|| {
        let mut last = LAST_TRY.lock().unwrap();
        if age().is_some_and(|a| a < REFRESH) || last.is_some_and(|t| t.elapsed() < RETRY) {
            return Ok(());
        }
        attempt(&mut last, net::get)
    });
}

/// For "Ready for offline": waits for a download that is under way, else tries now. A list under `REFRESH` old will do.
pub fn bring() -> Result<(), Fail> {
    let mut last = LAST_TRY.lock().unwrap();
    if age().is_some_and(|a| a < REFRESH) {
        return Ok(());
    }
    attempt(&mut last, net::insist)
}

/// "saved", "getting" (the first try, or one that reached the site), or "failed" when there is no list and the last try got none.
pub fn state() -> &'static str {
    let coming = || TRYING.lock().unwrap().is_some_and(|t| t.elapsed() > REACHED);
    match path().is_some_and(|p| p.exists()) {
        true => "saved",
        false if FAILED.load(Ordering::Relaxed) && !coming() => "failed",
        false => "getting",
    }
}

/// The saved list; empty when there is none.
pub fn load() -> Vec<Repeater> {
    path().and_then(|p| std::fs::read(p).ok()).and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    // the list's own shape, 2026-12-25, with made-up repeaters
    fn entry(id: u64, call: &str, city: &str, lat: f64, lon: f64, mode: &str, encode: &str, offset: i64, operational: u8) -> String {
        format!(
            r#"{{"id":{id},"callsign":"{call}","latitude":{lat},"longitude":{lon},"city":"{city}","group":"","internet_node":null,"mode":"{mode}","encode":"{encode}","decode":"","frequency":146940000,"offset":{offset},"description":"","power":"unknown","operational":{operational},"restriction":""}}"#
        )
    }

    fn reduced(entries: &[String]) -> Vec<Repeater> {
        reduce(serde_json::from_str(&format!("[{}]", entries.join(","))).unwrap())
    }

    #[test]
    fn keeps_working_repeaters_with_their_state() {
        let r = reduced(&[
            entry(1, "w0abc ", "Denver, CO", 39.74, -105.0, "FM", "100", -600000, 1),
            entry(2, "W4X", "Atlanta, Georgia", 33.7, -84.4, "FM", "CC1", 600000, 1),
            entry(3, "4L1X", "Tbilisi, Georgia", 41.7, 44.8, "FM", "0", 600000, 1),
            entry(4, "N0NODE", "Denver, CO", 39.74, -105.0, "FM", "", 0, 1),
            entry(5, "N0DEAD", "Denver, CO", 39.74, -105.0, "FM", "", -600000, 0),
            entry(6, "N0DATA", "Denver, CO", 39.74, -105.0, "AX25", "", -600000, 1),
        ]);
        assert_eq!(r.len(), 3);
        assert_eq!((r[0].call.as_str(), r[0].city.as_str(), r[0].mhz, r[0].shift.as_str(), r[0].tone.as_str(), r[0].id.as_str()), ("W0ABC", "Denver", 146.94, "-", "100.0", "08-h1"));
        assert_eq!((r[1].city.as_str(), r[1].tone.as_str(), r[1].id.as_str()), ("Atlanta", "", "13-h2"));
        assert_eq!((r[2].city.as_str(), r[2].tone.as_str(), r[2].id.as_str()), ("Tbilisi, Georgia", "", "hearham-h3"));
    }

    #[test]
    fn reads_the_state_however_it_is_written() {
        let at = |city| split_state(city, -90.0);
        assert_eq!(at("Palermo, ME"), ("Palermo", Some("23")));
        assert_eq!(at("Spokane, WA USA"), ("Spokane", Some("53")));
        assert_eq!(at("Clarke County, VA, USA"), ("Clarke County", Some("51")));
        assert_eq!(at("Bangor, PA 18013"), ("Bangor", Some("42")));
        assert_eq!(at("Sun Valley, NV."), ("Sun Valley", Some("32")));
        assert_eq!(at("Newport Ohio"), ("Newport", Some("39")));
        assert_eq!(at("Keene New Hampshire"), ("Keene", Some("33")));
        for none in ["Toronto ON", "Barrie, Canada, Ontario", "Florida", "Golden", "Rock in", "Bécancour", ""] {
            assert_eq!(at(none), (none, None));
        }
    }

    #[test]
    fn a_repeater_that_also_does_fm_is_not_digital_only() {
        assert_eq!(modes("DMR    ").unwrap(), ["DMR"]);
        assert_eq!(modes("D-star").unwrap(), ["D-STAR"]);
        assert_eq!(modes("YSF/FM ").unwrap(), ["Fusion"]);
        assert!(modes("P25/FM").unwrap().is_empty() && modes("NFM").unwrap().is_empty());
        let twice = |a: &str, b: &str| reduced(&[entry(1, "W0ABC", "Denver, CO", 39.74, -105.0, a, "", -600000, 1), entry(2, "W0ABC", "Denver, CO", 39.75, -105.0, b, "", -600000, 1)]);
        for r in [twice("DMR", "FM"), twice("FM", "DMR")] {
            assert!(r.len() == 1 && r[0].modes.is_empty(), "{r:?}");
        }
    }

    #[test]
    fn the_saved_list_reads_back() {
        let r = reduced(&[entry(1, "W0ABC", "Denver, CO", 39.74, -105.0, "DMR", "D023", -600000, 1)]);
        let back: Vec<Repeater> = serde_json::from_slice(&serde_json::to_vec(&r).unwrap()).unwrap();
        assert_eq!((back[0].id.as_str(), back[0].tone.as_str(), &back[0].modes), ("08-h1", "D023", &r[0].modes));
    }
}
