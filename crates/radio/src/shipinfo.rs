//! What public sources know about a ship, by its MMSI (issue "Ships: the card says nothing beyond what the ship sends" (#103)).
//! - Names: `data/ship-names.txt` of this repository, US ships from the FCC's licences (`ui/scripts/shipnames.py`),
//!   fetched once when the Ships screen first needs it and kept, so a name shows with no network.
//! - The card: Wikidata, asked only when a ship is opened, with the photo's author and licence from Wikimedia Commons.
use crate::harbour::state_dir;
use crate::net::{self, Fail};
use crate::terrain::{prune, write_atomic, younger, MAX_AGE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const NAMES: &str = "https://raw.githubusercontent.com/demian0311/squelch/main/data/ship-names.txt";
const NAMES_HEAD: &str = "squelch ship names 1";
/// The saved names are used at any age; past this a new copy is fetched beside them.
const NAMES_FRESH: Duration = Duration::from_secs(30 * 24 * 3600);
/// Between tries to fetch the names: at sea each one waits for its timeout.
const NAMES_RETRY: Duration = Duration::from_secs(5 * 60);

const SPARQL: &str = "https://query.wikidata.org/sparql";
const COMMONS: &str = "https://commons.wikimedia.org/w/api.php";
const PHOTO_PX: &str = "330";
const MAX_SHIPS: usize = 5000;
const INFO_FRESH: Duration = Duration::from_secs(90 * 24 * 3600);

static LOADED: Mutex<Option<HashMap<u32, String>>> = Mutex::new(None);
/// Held through a fetch, so there is only ever one.
static TRIED: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ShipInfo {
    /// False when Wikidata has no ship with this MMSI.
    pub known: bool,
    pub name: String,
    /// "offshore supply vessel built in 2009"
    pub about: String,
    pub kind: String,
    pub owner: String,
    pub operator: String,
    /// The year it entered service, else the year it was made.
    pub since: String,
    pub imo: String,
    /// Its Wikipedia article, else its Wikidata page.
    pub page: String,
    /// A small picture as a data URL; the page may only show images that come with it.
    pub photo: Option<String>,
    /// Who took the photo and its licence, which most licences ask to be shown.
    pub credit: String,
    pub photo_page: String,
}

/// A ship's MMSI starts with its country, 2 to 7; the simulator's (999…) and shore stations' are never looked up.
fn valid(mmsi: u32) -> bool {
    (200_000_000..800_000_000).contains(&mmsi)
}

// ── names ─────────────────────────────

fn names_path() -> Option<PathBuf> {
    Some(state_dir()?.join("ship-names.txt"))
}

/// None for anything that is not the list, such as a ship's wifi login page.
fn parse_names(text: &str) -> Option<HashMap<u32, String>> {
    let mut lines = text.lines();
    if lines.next()? != NAMES_HEAD {
        return None;
    }
    Some(lines.filter_map(|l| l.split_once('|')).filter_map(|(m, n)| Some((m.parse().ok()?, n.to_string()))).collect())
}

fn read_names() -> Option<HashMap<u32, String>> {
    parse_names(&std::fs::read_to_string(names_path()?).ok()?)
}

/// Fetches the names and keeps them. Nothing happens within `NAMES_RETRY` of the last try.
fn fetch_names() {
    let mut tried = TRIED.lock().unwrap();
    if tried.is_some_and(|t| t.elapsed() < NAMES_RETRY) {
        return;
    }
    let got = net::get(NAMES, 20).ok().and_then(|b| String::from_utf8(b).ok()).and_then(|t| Some((parse_names(&t)?, t)));
    *tried = Some(Instant::now());
    let Some((names, text)) = got else { return };
    if let Some(path) = names_path() {
        let _ = write_atomic(&path, text.as_bytes());
    }
    *LOADED.lock().unwrap() = Some(names);
}

/// Fetches the names unless a fresh copy is saved. Whether there are any now, old ones too.
pub fn ready_names() -> bool {
    if !names_path().is_some_and(|p| younger(&p, NAMES_FRESH)) {
        fetch_names();
    }
    names_path().is_some_and(|p| p.exists())
}

/// The names the FCC has for these ships; a ship it does not know is left out.
pub fn names(mmsis: &[u32]) -> HashMap<u32, String> {
    if !mmsis.iter().any(|m| valid(*m)) {
        return HashMap::new();
    }
    let have = {
        let mut loaded = LOADED.lock().unwrap();
        if loaded.is_none() {
            *loaded = read_names();
        }
        loaded.is_some()
    };
    if have {
        // an old copy answers now, a new one the next time
        std::thread::spawn(ready_names);
    } else {
        fetch_names();
    }
    let loaded = LOADED.lock().unwrap();
    let Some(all) = loaded.as_ref() else { return HashMap::new() };
    mmsis.iter().filter_map(|m| Some((*m, all.get(m)?.clone()))).collect()
}

// ── the card ─────────────────────────────

fn query(mmsi: u32) -> String {
    format!(
        r#"SELECT ?s ?sLabel ?sDescription ?kindLabel ?ownerLabel ?operatorLabel ?start ?made ?img ?imo ?article WHERE {{
?s wdt:P587 "{mmsi}". OPTIONAL{{?s wdt:P31 ?kind}} OPTIONAL{{?s wdt:P127 ?owner}} OPTIONAL{{?s wdt:P137 ?operator}}
OPTIONAL{{?s wdt:P729 ?start}} OPTIONAL{{?s wdt:P571 ?made}} OPTIONAL{{?s wdt:P18 ?img}} OPTIONAL{{?s wdt:P458 ?imo}}
OPTIONAL{{?article schema:about ?s; schema:isPartOf <https://en.wikipedia.org/>}}
SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul". }} }} ORDER BY ?s LIMIT 20"#
    )
}

/// The ship in Wikidata's answer and its picture's file name; None when the answer is not Wikidata's.
fn parse_info(body: &[u8]) -> Option<(ShipInfo, Option<String>)> {
    let v: Value = serde_json::from_slice(body).ok()?;
    let rows = v["results"]["bindings"].as_array()?;
    let Some(first) = rows.first() else { return Some((ShipInfo::default(), None)) };
    // one row per combination of values, and two ships may have had the number: the first ship's rows only
    let id = first["s"]["value"].as_str()?;
    let text = |k: &str| {
        let own = rows.iter().filter(|r| r["s"]["value"] == id);
        own.filter_map(|r| r[k]["value"].as_str()).find(|t| !unnamed(t)).unwrap_or("").to_string()
    };
    let year = |k: &str| text(k).get(..4).filter(|y| y.bytes().all(|b| b.is_ascii_digit())).unwrap_or("").to_string();
    let or = |a: String, b: String| if a.is_empty() { b } else { a };
    let info = ShipInfo {
        known: true,
        name: text("sLabel"),
        about: text("sDescription"),
        kind: text("kindLabel"),
        owner: text("ownerLabel"),
        operator: text("operatorLabel"),
        since: or(year("start"), year("made")),
        imo: text("imo"),
        page: or(text("article"), id.replacen("http://", "https://", 1)),
        ..Default::default()
    };
    let file = text("img").rsplit_once("/Special:FilePath/").map(|(_, f)| f.to_string());
    Some((info, file))
}

/// Wikidata gives a thing with no English label its number, "Q108044699", and an unknown value an address.
fn unnamed(t: &str) -> bool {
    t.contains("/.well-known/genid/") || t.strip_prefix('Q').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// The words of a piece of HTML: Commons gives a photo's author as a link.
fn plain(html: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in html.chars() {
        match c {
            '<' => tag = true,
            '>' if tag => tag = false,
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    let out = out.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#039;", "'").replace("&nbsp;", " ").replace("&amp;", "&");
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The small picture's address, its credit line and its page.
fn parse_photo(body: &[u8]) -> Option<(String, String, String)> {
    let v: Value = serde_json::from_slice(body).ok()?;
    let i = &v["query"]["pages"][0]["imageinfo"][0];
    let meta = |k: &str| plain(i["extmetadata"][k]["value"].as_str().unwrap_or(""));
    let credit = [meta("Artist"), meta("LicenseShortName")].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
    let https = |k: &str| i[k].as_str().filter(|u| u.starts_with("https://")).map(str::to_string);
    Some((https("thumburl")?, credit, https("descriptionurl")?))
}

/// `file` comes percent-encoded from Wikidata and goes on as it is.
fn photo(file: &str) -> Option<(String, String, String)> {
    let url = format!("{COMMONS}?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url%7Cextmetadata&iiextmetadatafilter=Artist%7CLicenseShortName&iiurlwidth={PHOTO_PX}&titles=File:{file}");
    let (thumb, credit, page) = parse_photo(&net::get(&url, 20).ok()?)?;
    Some((crate::hd::data_url(&net::get(&thumb, 20).ok()?)?, credit, page))
}

/// The saved answer at once, an old one with a new one fetched behind it for the next time. None for a number no ship has;
/// `Err` when neither the saved answers nor the network has one.
pub fn lookup(mmsi: u32) -> Result<Option<ShipInfo>, Fail> {
    if !valid(mmsi) {
        return Ok(None);
    }
    let path = state_dir().ok_or(Fail::Refused)?.join("ship-info").join(format!("{mmsi}.json"));
    let Some(saved) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()) else { return fetch(mmsi, &path).map(Some) };
    if !younger(&path, INFO_FRESH) {
        std::thread::spawn(move || fetch(mmsi, &path));
    }
    Ok(Some(saved))
}

fn fetch(mmsi: u32, path: &Path) -> Result<ShipInfo, Fail> {
    let ask = format!("query={}", query(mmsi));
    let body = net::ask(&["-G", "-H", "Accept: application/sparql-results+json", "--data-urlencode", &ask, SPARQL], 20)?;
    let (mut info, file) = parse_info(&body).ok_or(Fail::Refused)?;
    if let Some(file) = file {
        // a picture that did not come is asked for again next time
        let Some((data, credit, page)) = photo(&file) else { return Ok(info) };
        (info.photo, info.credit, info.photo_page) = (Some(data), credit, page);
    }
    if let Ok(json) = serde_json::to_vec(&info) {
        let _ = write_atomic(path, &json);
        if let Some(dir) = path.parent() {
            prune(dir, MAX_SHIPS, MAX_AGE);
        }
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_ships_own_number_is_looked_up() {
        assert!(valid(200_000_001) && valid(799_999_999));
        assert!(!valid(999_000_101) && !valid(3_669_999) && !valid(111_000_001));
        assert!(names(&[999_000_101]).is_empty());
    }

    #[test]
    fn reads_the_names_and_refuses_a_login_page() {
        let n = parse_names("squelch ship names 1\n200000001|CORAL TIDE\nbad line\n200000002|A|B\n").unwrap();
        assert_eq!(n.len(), 2);
        assert_eq!((n[&200_000_001].as_str(), n[&200_000_002].as_str()), ("CORAL TIDE", "A|B"));
        assert!(parse_names("<html>Welcome aboard</html>").is_none());
    }

    #[test]
    fn the_shipped_names_can_be_read() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/ship-names.txt");
        let n = parse_names(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert!(n.len() > 30_000);
        assert!(n.iter().all(|(m, name)| valid(*m) && !name.trim().is_empty()));
    }

    #[test]
    fn reads_wikidatas_answer() {
        // the layout of query.wikidata.org's answer, 2026-12-22; made-up ships
        let body = br#"{"results":{"bindings":[
            {"s":{"value":"http://www.wikidata.org/entity/Q1"},"sLabel":{"value":"Coral Tide"},"kindLabel":{"value":"Q77"},"start":{"value":"2009-01-01T00:00:00Z"},"made":{"value":"2008-01-01T00:00:00Z"},"img":{"value":"http://commons.wikimedia.org/wiki/Special:FilePath/Coral%20Tide.jpg"}},
            {"s":{"value":"http://www.wikidata.org/entity/Q1"},"sLabel":{"value":"Coral Tide"},"kindLabel":{"value":"cruise ship"}},
            {"s":{"value":"http://www.wikidata.org/entity/Q2"},"sLabel":{"value":"Other"},"ownerLabel":{"value":"Somebody"}}]}}"#;
        let (i, file) = parse_info(body).unwrap();
        assert!(i.known);
        assert_eq!((i.name.as_str(), i.kind.as_str(), i.owner.as_str(), i.since.as_str()), ("Coral Tide", "cruise ship", "", "2009"));
        assert_eq!(i.page, "https://www.wikidata.org/entity/Q1");
        assert_eq!(file.as_deref(), Some("Coral%20Tide.jpg"));
    }

    #[test]
    fn an_unknown_ship_is_an_answer_and_garbage_is_not() {
        assert!(!parse_info(br#"{"results":{"bindings":[]}}"#).unwrap().0.known);
        assert!(parse_info(b"<html>busy</html>").is_none());
    }

    #[test]
    fn a_photo_comes_with_its_credit() {
        let body = br#"{"query":{"pages":[{"imageinfo":[{"thumburl":"https://t/330px-a.jpg","descriptionurl":"https://c/File:a.jpg","extmetadata":{"Artist":{"value":"<a href=\"x\">Ann &amp; Bo</a>"},"LicenseShortName":{"value":"CC BY 2.0"}}}]}]}}"#;
        assert_eq!(parse_photo(body).unwrap(), ("https://t/330px-a.jpg".into(), "Ann & Bo, CC BY 2.0".into(), "https://c/File:a.jpg".into()));
    }
}
