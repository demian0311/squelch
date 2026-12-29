//! Number-station schedule, from Priyom's public calendar (priyom.org, CC BY-NC-SA 4.0). Never bundled: the
//! licence does not fit the app's GPL, so it is fetched at run time like the space station's orbit data.
//! Endpoint (no key, undocumented; read off priyom.org's own page script 2026-12-13):
//! `https://calendar2.priyom.org/events?timeMin=<ISO>&timeMax=<ISO>` → `{"items":[{"summary":"M12 10319kHz CW",
//! "start":{"dateTime":"2026-12-13T23:30:00.000Z"}}]}`. One file per UTC day in `~/.cache/squelch/numbers/`.
use crate::net::{self, Behind, Fail};
use crate::terrain::write_atomic;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::SystemTime;

const URL: &str = "https://calendar2.priyom.org/events";
/// UTC days asked for, today first.
const DAYS: i64 = 3;
/// A day's file older than this is fetched again (the calendar changes as listeners report).
const REFRESH_SECS: f64 = 6.0 * 3600.0;
/// The site is asked at most this often, whatever it answered.
const TRY_EVERY_SECS: f64 = 3600.0;

/// One scheduled transmission. `khz` is None for a search ("F06a Search [Last used: 9993kHz]").
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Event {
    pub station: String,
    pub khz: Option<f64>,
    pub mode: String,
    /// What follows the mode: "[Target: Pacific]", "(In case of traffic)", …
    pub note: String,
    /// Unix seconds.
    pub start: f64,
}

/// Splits "E11 5672kHz USB [Target: Europe]" into its parts; None for an empty summary.
pub fn parse_summary(s: &str, start: f64) -> Option<Event> {
    let mut words = s.split_whitespace();
    let station = words.next()?.to_string();
    let rest: Vec<&str> = words.collect();
    let khz = rest.first().and_then(|w| w.strip_suffix("kHz")).and_then(|n| n.parse::<f64>().ok()).filter(|k| *k > 0.0);
    let mut at = usize::from(khz.is_some());
    let mode = match rest.get(at) {
        Some(w) if khz.is_some() && !w.starts_with(['[', '(']) => {
            at += 1;
            w.to_string()
        }
        _ => String::new(),
    };
    Some(Event { station, khz, mode, note: rest[at..].join(" "), start })
}

/// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The civil date of a day number.
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { yoe + era * 400 + 1 } else { yoe + era * 400 }, m, d)
}

/// "2026-12-13T23:30:00.000Z" (or without the fraction) as Unix seconds; UTC only.
pub fn parse_time(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[10] != b'T' || !s.ends_with('Z') {
        return None;
    }
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let secs: f64 = s.get(17..s.len() - 1)?.parse().ok()?;
    let day = days_from_civil(n(0..4)?, n(5..7)?, n(8..10)?);
    Some((day * 86_400 + n(11..13)? * 3600 + n(14..16)? * 60) as f64 + secs)
}

/// "YYYY-MM-DD" of a day number.
fn day_name(day: i64) -> String {
    let (y, m, d) = civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Every event of one day's answer, in time order; None when it is not the calendar's JSON.
pub fn parse_day(json: &str) -> Option<Vec<Event>> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let mut out: Vec<Event> = v
        .get("items")?
        .as_array()?
        .iter()
        .filter_map(|it| {
            let start = parse_time(it.pointer("/start/dateTime")?.as_str()?)?;
            parse_summary(it.get("summary")?.as_str()?, start)
        })
        .collect();
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    Some(out)
}

fn cache_dir() -> Option<PathBuf> {
    Some(dirs::cache_dir()?.join("squelch").join("numbers"))
}

/// Fetches each of the next `DAYS` UTC days whose file is missing or older than `REFRESH_SECS`, at most once
/// per `TRY_EVERY_SECS` once the site was reached, and deletes the files of days before yesterday. A file is replaced
/// only by an answer that parses. Offline, the cached days stay.
fn refresh(now: f64, get: net::Get) -> Result<(), Fail> {
    static LAST_TRY: Mutex<f64> = Mutex::new(f64::NEG_INFINITY);
    // held through the fetch, so there is only ever one
    let mut last = LAST_TRY.lock().unwrap_or_else(|e| e.into_inner());
    let Some(dir) = cache_dir() else { return Ok(()) };
    let today = (now / 86_400.0).floor() as i64;
    let stale: Vec<i64> = (today..today + DAYS)
        .filter(|d| {
            let age = std::fs::metadata(dir.join(format!("{}.json", day_name(*d)))).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
            age.is_none_or(|a| a.as_secs_f64() > REFRESH_SECS)
        })
        .collect();
    if stale.is_empty() || now - *last < TRY_EVERY_SECS {
        return Ok(());
    }
    for d in stale {
        let url = format!("{URL}?timeMin={}T00:00:00.000Z&timeMax={}T00:00:00.000Z", day_name(d), day_name(d + 1));
        let got = match get(&url, 20) {
            Err(Fail::Away) => return Err(Fail::Away),
            got => got,
        };
        *last = now;
        // a day that breaks off is left for the next time, and so are the days after it
        let text = String::from_utf8(got?).map_err(|_| Fail::Refused)?;
        if parse_day(&text).is_some() {
            let _ = write_atomic(&dir.join(format!("{}.json", day_name(d))), text.as_bytes());
        }
    }
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let oldest = day_name(today - 1);
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.ends_with(".json") && name.as_str() < oldest.as_str() {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    Ok(())
}

fn clock() -> f64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs_f64()
}

/// The saved events at once, with stale days fetched behind them (`stamp` moves when one lands). With none saved it waits
/// for the first try.
pub fn events() -> Vec<Event> {
    static BEHIND: Behind = Behind::new();
    let mut have = load(clock());
    if have.is_empty() {
        let _ = refresh(clock(), net::get);
        have = load(clock());
    }
    BEHIND.run(|| refresh(clock(), net::get));
    have
}

/// For "Ready for offline": the days ahead, if they are not here and fresh.
pub fn bring() -> Result<(), Fail> {
    refresh(clock(), net::insist)?;
    // the site may have been asked too lately to be asked again
    fetched_days((clock() / 86_400.0).floor() as i64).next().map(drop).ok_or(Fail::Refused)
}

fn fetched_days(from: i64) -> impl Iterator<Item = SystemTime> {
    let dir = cache_dir();
    (from..from + DAYS).filter_map(move |d| std::fs::metadata(dir.as_ref()?.join(format!("{}.json", day_name(d)))).ok()?.modified().ok())
}

/// When the days ahead were fetched, Unix seconds: the oldest of them. None with none saved.
pub fn fetched() -> Option<f64> {
    let t = fetched_days((clock() / 86_400.0).floor() as i64).min()?;
    Some(t.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs_f64())
}

/// Moves when a day lands.
pub fn stamp() -> Option<SystemTime> {
    fetched_days((clock() / 86_400.0).floor() as i64).max()
}

/// The cached events from yesterday through the last fetched day, in time order.
fn load(now: f64) -> Vec<Event> {
    let Some(dir) = cache_dir() else { return Vec::new() };
    let today = (now / 86_400.0).floor() as i64;
    let mut out: Vec<Event> = (today - 1..today + DAYS).filter_map(|d| std::fs::read_to_string(dir.join(format!("{}.json", day_name(d)))).ok()).filter_map(|t| parse_day(&t)).flatten().collect();
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_summary_shape() {
        let e = parse_summary("E11 5672kHz USB [Target: Europe]", 0.0).unwrap();
        assert_eq!((e.station.as_str(), e.khz, e.mode.as_str(), e.note.as_str()), ("E11", Some(5672.0), "USB", "[Target: Europe]"));
        let e = parse_summary("V13 15388kHz USB/AM [Target: East Asia]", 0.0).unwrap();
        assert_eq!((e.mode.as_str(), e.note.as_str()), ("USB/AM", "[Target: East Asia]"));
        let e = parse_summary("M12 10319kHz CW", 0.0).unwrap();
        assert_eq!((e.khz, e.mode.as_str(), e.note.as_str()), (Some(10319.0), "CW", ""));
        let e = parse_summary("F06a Search [Last used: 9993kHz]", 0.0).unwrap();
        assert_eq!((e.station.as_str(), e.khz, e.mode.as_str(), e.note.as_str()), ("F06a", None, "", "Search [Last used: 9993kHz]"));
        let e = parse_summary("S06 4625.5kHz (In case of traffic)", 0.0).unwrap();
        assert_eq!((e.khz, e.mode.as_str(), e.note.as_str()), (Some(4625.5), "", "(In case of traffic)"));
        assert!(parse_summary("  ", 0.0).is_none());
    }

    #[test]
    fn times_are_utc_unix_seconds() {
        assert_eq!(parse_time("1970-01-01T00:00:00Z"), Some(0.0));
        assert_eq!(parse_time("2026-12-13T23:30:00.000Z"), Some(1_797_204_600.0));
        assert_eq!(parse_time("2024-02-29T12:00:00.500Z"), Some(1_709_208_000.5));
        assert_eq!(parse_time("2026-12-13 23:30"), None);
        assert_eq!(day_name(1_797_204_600 / 86_400), "2026-12-13");
        for d in [-1, 0, 19_000, 20_800] {
            let (y, m, dd) = civil_from_days(d);
            assert_eq!(days_from_civil(y, m, dd), d);
        }
    }

    #[test]
    fn a_day_parses_in_time_order() {
        let json = r#"{"items":[
            {"summary":"M12 10319kHz CW","start":{"dateTime":"2026-12-13T23:30:00.000Z"}},
            {"summary":"E11 5672kHz USB","start":{"dateTime":"2026-12-13T06:10:00.000Z"}},
            {"summary":"broken","start":{}}]}"#;
        let day = parse_day(json).unwrap();
        assert_eq!(day.iter().map(|e| e.station.as_str()).collect::<Vec<_>>(), ["E11", "M12"]);
        assert!(parse_day("\"maxResults must be an integer between 1 and 300 inclusive\"").is_none());
    }
}
