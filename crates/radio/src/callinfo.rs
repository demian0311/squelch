//! What the FCC licence record says about a US amateur call sign, from callook.info (a free JSON copy of the FCC's
//! amateur licences, no key). Asked only when a station's card opens, with curl, kept in `~/.cache/squelch/calls/`.
//! Calls that are not US-shaped never reach the network: callook answers INVALID for them (checked 2026-11-27).
use crate::net::{self, Fail};
use crate::terrain::{prune, write_atomic, younger};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;

const URL: &str = "https://callook.info";
const MAX_CALLS: usize = 5000;
/// "No licence" is asked again after this: licences are issued daily.
const UNKNOWN_FRESH: Duration = Duration::from_secs(24 * 3600);
const MAX_AGE: Duration = Duration::from_secs(90 * 24 * 3600);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct CallInfo {
    /// False when the FCC has no current licence for this call.
    pub known: bool,
    /// The licensee as a person reads it ("Joshua D Wells"), or the club's name.
    pub name: String,
    /// "PERSON" or "CLUB".
    pub kind: String,
    /// Licence class ("EXTRA", "GENERAL", "TECHNICIAN"…); empty for clubs.
    pub class: String,
    /// "Newington, CT": city and state of the licence address, nothing finer.
    pub city: String,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// Six-character Maidenhead square.
    pub grid: String,
    /// The licence on the FCC's own site.
    pub uls_url: String,
}

/// A US amateur call: A[A-L], K, N or W (with one more letter or not), a digit, one to three letters.
pub fn us_call(call: &str) -> bool {
    let b = call.as_bytes();
    let Some(d) = b.iter().position(u8::is_ascii_digit) else { return false };
    let (pre, rest) = (&b[..d], &b[d + 1..]);
    let pre_ok = match pre {
        [b'A', x] => (b'A'..=b'L').contains(x),
        [b'K' | b'N' | b'W'] => true,
        [b'K' | b'N' | b'W', x] => x.is_ascii_uppercase(),
        _ => false,
    };
    pre_ok && (1..=3).contains(&rest.len()) && rest.iter().all(u8::is_ascii_uppercase)
}

/// "WELLS, JOSHUA D" → "Joshua D Wells"; a club's name is only re-cased.
fn person(name: &str, club: bool) -> String {
    let title = |s: &str| {
        s.split_whitespace()
            .map(|w| {
                let mut c = w.chars();
                c.next().map(|f| f.to_uppercase().chain(c.flat_map(char::to_lowercase)).collect::<String>()).unwrap_or_default()
            })
            .collect::<Vec<_>>()
            .join(" ")
    };
    match (club, name.split_once(',')) {
        (false, Some((last, first))) => format!("{} {}", title(first.trim()), title(last.trim())),
        _ => title(name),
    }
}

/// "NEWINGTON, CT 06111" → "Newington, CT".
fn city(line2: &str) -> String {
    let Some((town, rest)) = line2.split_once(',') else { return String::new() };
    let state = rest.split_whitespace().next().unwrap_or("");
    format!("{}, {state}", person(town, true))
}

fn parse(body: &str) -> Option<CallInfo> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let text = |p: &str| v.pointer(p).and_then(|x| x.as_str()).unwrap_or("").to_string();
    match text("/status").as_str() {
        "VALID" => {}
        "INVALID" => return Some(CallInfo::default()),
        // "UPDATING", for some minutes each day, is no answer
        _ => return None,
    }
    let club = text("/type") == "CLUB";
    let num = |p: &str| text(p).parse::<f64>().ok();
    Some(CallInfo {
        known: true,
        name: person(&text("/name"), club),
        kind: text("/type"),
        class: text("/current/operClass"),
        city: city(&text("/address/line2")),
        lat: num("/location/latitude"),
        lon: num("/location/longitude"),
        grid: text("/location/gridsquare"),
        uls_url: Some(text("/otherInfo/ulsUrl")).filter(|u| u.starts_with("https://")).unwrap_or_default(),
    })
}

fn cache_dir() -> Option<PathBuf> {
    Some(dirs::cache_dir()?.join("squelch").join("calls"))
}

/// None when the call is not US-shaped; `Err` when neither the cache nor the network has an answer.
pub fn lookup(call: &str) -> Result<Option<CallInfo>, Fail> {
    let Some(call) = call.split('/').next().map(str::to_ascii_uppercase).filter(|c| us_call(c)) else { return Ok(None) };
    let path = cache_dir().ok_or(Fail::Refused)?.join(format!("{call}.json"));
    let saved: Option<CallInfo> = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok());
    if saved.as_ref().is_some_and(|i| i.known || younger(&path, UNKNOWN_FRESH)) {
        return Ok(saved);
    }
    // an old "no licence" is not repeated with no network: it can have been wrong
    let info = net::get(&format!("{URL}/{call}/json"), 15).and_then(|b| std::str::from_utf8(&b).ok().and_then(parse).ok_or(Fail::Refused))?;
    if let Ok(json) = serde_json::to_vec(&info) {
        let _ = write_atomic(&path, &json);
        if let Some(dir) = path.parent() {
            prune(dir, MAX_CALLS, MAX_AGE);
        }
    }
    Ok(Some(info))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_us_calls_reach_the_network() {
        for c in ["W1AW", "K7RLE", "KE8YOU", "N7FAN", "AD9AR", "AA3M", "KA0SPM", "WY6R"] {
            assert!(us_call(c), "{c}");
        }
        for c in ["JA1UQA", "VE3ODR", "VK9XY", "XE1EE", "LU4DTD", "AM1ABC", "W1", "W1ABCD", "<...>", "KE0QQQX"] {
            assert!(!us_call(c), "{c}");
        }
    }

    #[test]
    fn reads_the_licence_record() {
        // callook's answer for W1AW, 2026-11-27 (trimmed)
        let body = r#"{"status":"VALID","type":"CLUB","current":{"callsign":"W1AW","operClass":""},"name":"ARRL HQ OPERATORS CLUB",
            "address":{"line1":"225 MAIN ST","line2":"NEWINGTON, CT 06111"},"location":{"latitude":"41.714707","longitude":"-72.728411","gridsquare":"FN31pr"},
            "otherInfo":{"ulsUrl":"https://wireless2.fcc.gov/UlsApp/UlsSearch/license.jsp?licKey=780866"}}"#;
        let i = parse(body).unwrap();
        assert!(i.known);
        assert_eq!(i.name, "Arrl Hq Operators Club");
        assert_eq!(i.city, "Newington, CT");
        assert_eq!(i.grid, "FN31pr");
        assert_eq!(i.lat, Some(41.714707));
        assert!(i.uls_url.starts_with("https://wireless2.fcc.gov/"));
        assert_eq!(parse(r#"{"status":"INVALID"}"#), Some(CallInfo::default()));
        assert_eq!(parse(r#"{"status":"UPDATING"}"#), None);
        assert_eq!(parse("garbage"), None);
    }

    #[test]
    fn a_person_reads_first_name_first() {
        assert_eq!(person("WELLS, JOSHUA D", false), "Joshua D Wells");
    }
}
