//! What a public database knows about one aircraft, by its address: type, owner, a photo. Asked only when a plane is
//! opened, with curl, and kept in `~/.cache/squelch/aircraft/`. What it does not know comes from the list downloaded in
//! Settings (`planetypes`), also offline. The usual route of a flight comes from Virtual Radar Server's standing data (CC0).
use crate::net::{self, Fail};
use crate::planetypes::{self, Facts};
use crate::terrain::{prune, write_atomic, younger};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

const URL: &str = "https://api.adsbdb.com/v0/aircraft";
const MAX_PLANES: usize = 2000;
/// A plane saved as unknown or without a photo is asked about again after this, behind the saved answer.
const GAPS_FRESH: Duration = Duration::from_secs(30 * 24 * 3600);
const MAX_AGE: Duration = Duration::from_secs(90 * 24 * 3600);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct PlaneInfo {
    /// False when the database has never heard of this address.
    pub known: bool,
    pub maker: String,
    pub model: String,
    /// "B738"; empty in answers kept before 2026-12-24.
    #[serde(default)]
    pub icao_type: String,
    pub owner: String,
    pub registration: String,
    /// The year it was built, from the downloaded list; never in a kept answer.
    #[serde(default)]
    pub year: String,
    /// A small picture as a data URL; the page may only show images that come with it.
    pub photo: Option<String>,
}

fn valid(icao: &str) -> bool {
    icao.len() == 6 && icao.bytes().all(|b| b.is_ascii_hexdigit())
}

fn parse(body: &str) -> Option<(PlaneInfo, Option<String>)> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let r = v.get("response")?;
    if let Some(words) = r.as_str() {
        // any other words, such as "too many requests", are no answer
        return words.starts_with("unknown").then(|| (PlaneInfo::default(), None));
    }
    let a = r.get("aircraft")?;
    let text = |k: &str| a.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let info = PlaneInfo { known: true, maker: text("manufacturer"), model: text("type"), icao_type: text("icao_type"), owner: text("registered_owner"), registration: text("registration"), year: String::new(), photo: None };
    Some((info, a.get("url_photo_thumbnail").and_then(|x| x.as_str()).map(str::to_string)))
}

fn cache_dir() -> Option<PathBuf> {
    Some(dirs::cache_dir()?.join("squelch").join("aircraft"))
}

/// The database's answer, kept or new.
fn asked(icao: &str) -> Result<PlaneInfo, Fail> {
    let path = cache_dir().ok_or(Fail::Refused)?.join(format!("{}.json", icao.to_ascii_uppercase()));
    let saved: Option<PlaneInfo> = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok());
    match saved {
        // one without a photo can be from a day the photo did not arrive
        Some(i) if i.photo.is_some() || younger(&path, GAPS_FRESH) => Ok(i),
        Some(i) => {
            std::thread::spawn({
                let icao = icao.to_string();
                move || fetch(&icao, &path)
            });
            Ok(i)
        }
        None => fetch(icao, &path),
    }
}

fn fetch(icao: &str, path: &Path) -> Result<PlaneInfo, Fail> {
    // it answers 404 with "unknown aircraft", which is an answer: without curl's own -f
    let body = net::ask(&["--no-fail", &format!("{URL}/{icao}")], 15)?;
    let (mut info, thumb) = std::str::from_utf8(&body).ok().and_then(parse).ok_or(Fail::Refused)?;
    if let Some(url) = thumb {
        match net::get(&url, 15) {
            Ok(b) => info.photo = crate::hd::data_url(&b),
            // the site has no such picture
            Err(Fail::Refused) => {}
            // not kept, so it is asked for again next time
            Err(_) => return Ok(info),
        }
    }
    if let Ok(json) = serde_json::to_vec(&info) {
        let _ = write_atomic(path, &json);
        if let Some(dir) = path.parent() {
            prune(dir, MAX_PLANES, MAX_AGE);
        }
    }
    Ok(info)
}

/// The downloaded list fills what the database left empty; with neither, nothing.
fn with_list(info: Option<PlaneInfo>, facts: Option<Facts>, icao_type: Option<String>) -> Option<PlaneInfo> {
    if facts.is_none() && icao_type.is_none() {
        return info;
    }
    let f = facts.unwrap_or_default();
    let mut i = info.unwrap_or_default();
    if i.maker.is_empty() && i.model.is_empty() {
        i.model = f.name;
    }
    for (have, from) in [(&mut i.owner, f.owner), (&mut i.registration, f.registration), (&mut i.icao_type, icao_type.unwrap_or_default())] {
        if have.is_empty() {
            *have = from;
        }
    }
    i.year = f.year;
    i.known = true;
    Some(i)
}

/// What the database and the downloaded list know; None for what is no address, `Err` when neither knows or could be asked.
pub fn lookup(icao: &str) -> Result<Option<PlaneInfo>, Fail> {
    if !valid(icao) {
        return Ok(None);
    }
    let asked = asked(icao);
    let why = asked.as_ref().err().copied();
    let found = with_list(asked.ok(), planetypes::facts(icao), planetypes::types(&[icao.to_string()]).remove(icao));
    found.map(Some).ok_or(why.unwrap_or(Fail::Refused))
}

const ROUTES: &str = "https://raw.githubusercontent.com/vradarserver/standing-data/main/routes/schema-01";
/// The list of an airline's routes is fetched again after this.
const ROUTES_AGE: Duration = Duration::from_secs(30 * 24 * 3600);

/// The airline's three letters of a callsign like "CFG144"; a registration or a private callsign has no route.
fn airline(callsign: &str) -> Option<&str> {
    let code = callsign.get(..3)?;
    (code.bytes().all(|b| b.is_ascii_uppercase()) && callsign.as_bytes().get(3)?.is_ascii_digit()).then_some(code)
}

/// "CFG144,CFG,144,CFG,EDDF-MDPP-MDSD-EDDF" as its airports, in the order flown.
fn route_in(csv: &str, callsign: &str) -> Vec<String> {
    csv.lines()
        .filter_map(|l| l.trim_end().split_once(','))
        .find(|(c, _)| *c == callsign)
        .and_then(|(_, rest)| rest.rsplit(',').next())
        .map_or_else(Vec::new, |r| r.split('-').map(str::to_string).collect())
}

/// The airports a flight usually calls at (ICAO codes); empty when not known. An airline's whole list is fetched and kept,
/// so the server is not told which flight was heard. An old list answers at once, and a new one is fetched behind it.
pub fn usual_route(callsign: &str) -> Vec<String> {
    let Some((code, dir)) = airline(callsign).zip(crate::harbour::kept("routes")) else { return vec![] };
    let path = dir.join(format!("{code}.csv"));
    let url = format!("{ROUTES}/{}/{code}-all.csv", &code[..1]);
    let fetch = {
        let path = path.clone();
        // an airline without a list is an error, asked again at the next opening
        move || net::get(&url, 15).map(|csv| write_atomic(&path, &csv))
    };
    if !path.exists() {
        let _ = fetch();
    } else if !younger(&path, ROUTES_AGE) {
        std::thread::spawn(fetch);
    }
    std::fs::read_to_string(&path).map_or_else(|_| vec![], |csv| route_in(&csv, callsign))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_database_answer() {
        // api.adsbdb.com/v0/aircraft/A9C508, 2026-11-03
        let body = r#"{"response":{"aircraft":{"type":"777 323ER","icao_type":"B77W","manufacturer":"Boeing","mode_s":"A9C508","registration":"N729AN","registered_owner":"American Airlines","url_photo_thumbnail":"https://x/y.jpg"}}}"#;
        let (i, thumb) = parse(body).unwrap();
        assert!(i.known);
        assert_eq!((i.maker.as_str(), i.model.as_str(), i.owner.as_str(), i.registration.as_str()), ("Boeing", "777 323ER", "American Airlines", "N729AN"));
        assert_eq!(i.icao_type, "B77W");
        assert_eq!(thumb.as_deref(), Some("https://x/y.jpg"));
    }

    #[test]
    fn an_unknown_plane_is_an_answer_and_garbage_is_not() {
        assert!(!parse(r#"{"response":"unknown aircraft"}"#).unwrap().0.known);
        assert!(parse(r#"{"response":"too many requests"}"#).is_none());
        assert!(parse("<html>busy</html>").is_none());
    }

    #[test]
    fn the_list_fills_what_the_database_does_not_know() {
        let f = Facts { registration: "D-ANRI".into(), name: "Airbus A330-900".into(), year: "2023".into(), owner: "X".into() };
        let missed = with_list(Some(PlaneInfo::default()), Some(f.clone()), Some("A339".into())).unwrap();
        assert!(missed.known);
        assert_eq!((missed.model.as_str(), missed.icao_type.as_str(), missed.year.as_str()), ("Airbus A330-900", "A339", "2023"));
        assert_eq!(with_list(None, Some(f.clone()), None).unwrap().owner, "X");
        let had = PlaneInfo { known: true, maker: "Airbus".into(), model: "A330 941N".into(), owner: "Condor".into(), ..Default::default() };
        let both = with_list(Some(had), Some(f), None).unwrap();
        assert_eq!((both.model.as_str(), both.owner.as_str(), both.year.as_str()), ("A330 941N", "Condor", "2023"));
        assert!(with_list(None, None, None).is_none());
        assert!(!with_list(Some(PlaneInfo::default()), None, None).unwrap().known);
    }

    #[test]
    fn reads_a_flights_airports() {
        // CFG-all.csv, 2026-12-27
        let csv = "\u{feff}Callsign,Code,Number,AirlineCode,AirportCodes\r\nCFG144,CFG,144,CFG,EDDF-MDPP-MDSD-EDDF\r\nCFG145,CFG,145,CFG,BKPR-EDDL\r\n";
        assert_eq!(route_in(csv, "CFG144"), ["EDDF", "MDPP", "MDSD", "EDDF"]);
        assert!(route_in(csv, "CFG14").is_empty());
        assert_eq!(airline("CFG144"), Some("CFG"));
        assert!(["N222GY", "../1", "CFG", "ABCD1", "É1", ""].iter().all(|c| airline(c).is_none()));
    }

    #[test]
    fn only_addresses_reach_the_network() {
        assert!(valid("A9C508"));
        assert!(!valid("../etc") && !valid("A9C50") && !valid("A9C50G"));
    }
}
