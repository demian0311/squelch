//! Ham repeaters: the user's own file, made from RepeaterBook's Google Earth (KML) exports, plus Hearham's list (`hearham`).
//! The `repeaters` example converts the KML; the UI names repeater outputs from the file.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Repeater {
    pub call: String,
    pub city: String,
    /// Output frequency: what a receiver hears.
    pub mhz: f64,
    /// Input offset: "+", "-", "s" for a non-standard split, or "" for none listed.
    pub shift: String,
    /// CTCSS tone in Hz ("123.0"), DCS code ("D023") or "CSQ"; empty when none listed.
    #[serde(default)]
    pub tone: String,
    pub lat: f64,
    pub lon: f64,
    /// Digital modes and links, from the per-mode files it also appears in.
    #[serde(default)]
    pub modes: Vec<String>,
    /// RepeaterBook's "state_id-ID", or the state and Hearham's id ("08-h123"); unique across files.
    pub id: String,
    #[serde(skip)]
    pub on_air: bool,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Repeaters {
    #[serde(default, rename = "repeater")]
    pub list: Vec<Repeater>,
}

/// Per-mode export files, by a word in the file name.
const MODE_FILES: [(&str, &str); 12] = [
    ("DMR", "DMR"), ("P-25", "P25"), ("NXDN", "NXDN"), ("NXDA", "NXDN"), ("D-Star", "D-STAR"), ("Fusion", "Fusion"), ("M17", "M17"),
    ("ATV", "ATV"), ("AllStar", "AllStar"), ("Echolink", "EchoLink"), ("IRLP", "IRLP"), ("WIRES", "WIRES-X"),
];

/// The mode a RepeaterBook file lists, from its name ("Colorado DMR.kml" → DMR); None for "All" and band files.
pub fn file_mode(name: &str) -> Option<&'static str> {
    MODE_FILES.iter().find(|(word, _)| name.contains(word)).map(|&(_, mode)| mode)
}

fn between<'a>(s: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let start = s.find(open)? + open.len();
    let end = s[start..].find(close)?;
    Some(&s[start..start + end])
}

/// Every list in an export, each with its mode. The US-wide file holds one KML document per list
/// ("Florida DMR.kml"), so a list's name inside the file beats the name of the file it is in.
pub fn parse_export(file: &str, text: &str) -> Vec<(Option<&'static str>, Vec<Repeater>)> {
    const OPEN: &str = "<name>";
    const CLOSE: &str = ".kml</name>";
    let mut lists = vec![];
    let (mut rest, mut mode) = (text, file_mode(file));
    while let Some(start) = rest.find(CLOSE).and_then(|end| rest[..end].rfind(OPEN).map(|s| (s, end))) {
        let (start, end) = start;
        lists.push((mode, parse_kml(&rest[..start])));
        mode = file_mode(&rest[start + OPEN.len()..end]).or(file_mode(file));
        rest = &rest[end + CLOSE.len()..];
    }
    lists.push((mode, parse_kml(rest)));
    lists
}

/// Every placemark in a RepeaterBook KML export. Entries that don't parse are skipped.
pub fn parse_kml(text: &str) -> Vec<Repeater> {
    text.split("<Placemark>").skip(1).filter_map(parse_placemark).collect()
}

// <description>City <![CDATA[ <br> ]]> 147.04500+ 123.0 <![CDATA[ <br> ]]> On-air: Yes ... ID=185' ...
// or, in the US-wide file, the whole description inside one CDATA.
fn parse_placemark(p: &str) -> Option<Repeater> {
    let p = p.split("</Placemark>").next()?;
    // the US-wide file leaves out an empty call
    let call = between(p, "<name>", "</name>").unwrap_or("").trim().to_string();
    let desc = between(p, "<description>", "</description>")?.replace("<![CDATA[", "").replace("]]>", "");
    let desc = desc.as_str();
    let mut parts = desc.split("<br>");
    let city = parts.next()?.trim().to_string();
    let mut freq = parts.next()?.split_whitespace();
    let f = freq.next()?;
    // "x" is not explained in the export; the output frequency is still good, so it counts as a split
    let (num, shift) = match f.strip_suffix(['+', '-', 's', 'x']) {
        Some(n) => (n, if f.ends_with('x') { "s" } else { &f[n.len()..] }),
        None => (f, ""),
    };
    let mhz: f64 = num.parse().ok()?;
    let tone = freq.next().unwrap_or("").to_string();
    let on_air = between(desc, "On-air:", "<").map_or(true, |s| s.trim() != "No");
    let state = between(desc, "state_id=", "&")?;
    let id = between(desc, "ID=", "'")?;
    let mut coords = between(p, "<coordinates>", "</coordinates>")?.split(',');
    let lon: f64 = coords.next()?.trim().parse().ok()?;
    let lat: f64 = coords.next()?.trim().parse().ok()?;
    Some(Repeater { call, city, mhz, shift: shift.into(), tone, lat, lon, modes: vec![], id: format!("{state}-{id}"), on_air })
}

/// Great-circle distance in km.
pub fn km_between((lat1, lon1): (f64, f64), (lat2, lon2): (f64, f64)) -> f64 {
    let (p1, p2) = (lat1.to_radians(), lat2.to_radians());
    let a = ((p2 - p1) / 2.0).sin().powi(2) + p1.cos() * p2.cos() * ((lon2 - lon1).to_radians() / 2.0).sin().powi(2);
    2.0 * 6371.0 * a.sqrt().asin()
}

/// Repeaters kept around a location given as a ZIP code or "lat, lon"; a state keeps its own.
pub const NEARBY_KM: f64 = 100.0;

/// Repeaters the map can reach: the corner of its widest view at its longest range.
pub const MAP_KM: f64 = 900.0;

/// Merge parsed files (each with the mode its file name gives) and drop off-air entries.
pub fn merge(files: Vec<(Option<&str>, Vec<Repeater>)>) -> Vec<Repeater> {
    let mut by_id: BTreeMap<String, Repeater> = BTreeMap::new();
    for (mode, list) in files {
        for r in list {
            let e = by_id.entry(r.id.clone()).or_insert(r);
            if let Some(m) = mode {
                if !e.modes.iter().any(|x| x == m) {
                    e.modes.push(m.into());
                }
            }
        }
    }
    let mut list: Vec<_> = by_id.into_values().filter(|r| r.on_air).collect();
    list.sort_by(|a, b| a.mhz.total_cmp(&b.mhz));
    list
}

/// Those within `km` of `near`, one per output frequency: the nearest, or the first without a location.
pub fn nearby<'a>(list: impl IntoIterator<Item = &'a Repeater>, near: Option<(f64, f64)>, km: f64) -> Vec<Repeater> {
    let dist = |r: &Repeater| near.map_or(0.0, |n| km_between(n, (r.lat, r.lon)));
    let mut by_hz: BTreeMap<u64, &Repeater> = BTreeMap::new();
    for r in list.into_iter().filter(|r| dist(r) <= km) {
        let hz = (r.mhz * 1e6).round() as u64;
        match by_hz.get(&hz) {
            Some(old) if dist(old) <= dist(&r) => {}
            _ => {
                by_hz.insert(hz, r);
            }
        }
    }
    by_hz.into_values().cloned().collect()
}

/// Everything within `km` of `near`, for the map: several repeaters may share an output frequency.
pub fn within<'a>(list: impl IntoIterator<Item = &'a Repeater>, near: (f64, f64), km: f64) -> Vec<Repeater> {
    list.into_iter().filter(|r| km_between(near, (r.lat, r.lon)) <= km).cloned().collect()
}

/// Those RepeaterBook lists under a state, by its state_id.
pub fn in_state<'a>(list: &'a [Repeater], state_id: &'a str) -> impl Iterator<Item = &'a Repeater> {
    list.iter().filter(move |r| r.id.split('-').next() == Some(state_id))
}

/// Two entries on one output frequency within this many km are taken to be one repeater: lists place them loosely.
pub const SAME_KM: f64 = 40.0;

/// The user's own list, plus what only `extra` has.
pub fn combine(mut own: Vec<Repeater>, extra: Vec<Repeater>) -> Vec<Repeater> {
    let khz = |r: &Repeater| (r.mhz * 1e3).round() as u64;
    let mut at: HashMap<u64, Vec<(f64, f64)>> = HashMap::new();
    for r in &own {
        at.entry(khz(r)).or_default().push((r.lat, r.lon));
    }
    own.extend(extra.into_iter().filter(|r| !at.get(&khz(r)).is_some_and(|l| l.iter().any(|&p| km_between(p, (r.lat, r.lon)) <= SAME_KM))));
    own
}

pub type Stamps = [Option<SystemTime>; 2];
/// The combined list and the modification times of the two files it was read from.
static SHARED: Mutex<Option<(Stamps, Arc<Vec<Repeater>>)>> = Mutex::new(None);

impl Repeaters {
    pub fn path() -> Option<PathBuf> {
        dirs::config_dir().map(|d| d.join("squelch").join("repeaters.toml"))
    }

    /// The user's repeaters file; empty when there is none.
    pub fn load() -> Result<Vec<Repeater>> {
        let Some(path) = Self::path().filter(|p| p.exists()) else { return Ok(vec![]) };
        let text = std::fs::read_to_string(&path)?;
        let r: Repeaters = toml::from_str(&text).with_context(|| format!("in {}", path.display()))?;
        Ok(r.list)
    }

    /// When the user's file and Hearham's list last changed.
    pub fn stamps() -> Stamps {
        [Self::path(), crate::hearham::path()].map(|p| p?.metadata().ok()?.modified().ok())
    }

    /// The user's file and Hearham's list as one, read once and again only after either changes: the whole US takes a moment.
    /// A user's file that does not parse leaves Hearham's.
    pub fn shared() -> Arc<Vec<Repeater>> {
        let stamps = Self::stamps();
        let mut shared = SHARED.lock().unwrap();
        if let Some((at, list)) = shared.as_ref() {
            if *at == stamps {
                return list.clone();
            }
        }
        let own = Self::load().unwrap_or_else(|e| {
            eprintln!("repeaters: {e:#}");
            vec![]
        });
        let list = Arc::new(combine(own, crate::hearham::load()));
        *shared = Some((stamps, list.clone()));
        list
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn placemark(call: &str, city: &str, freq: &str, air: &str, id: u32, lon: f64, lat: f64) -> String {
        format!(
            "  <Placemark>\r\n    <name>{call}</name>\r\n    \t<styleUrl>IDLE</styleUrl>\r\n    <description>{city}\r\n \
             <![CDATA[ <br>  ]]> {freq}\r\n <![CDATA[ <br>  ]]> On-air: {air}                    <![CDATA[<br> \
             <a href='https://www.repeaterbook.com/repeaters/details.php?state_id=08&ID={id}'>Click for Details</a>    ]]>\r\n \
             </description>\r\n    <Point>\r\n      <coordinates>{lon}, {lat},0</coordinates>\r\n    </Point>  \r\n  </Placemark>\r\n"
        )
    }

    /// The example in docs/repeaters.md is a file the app reads.
    #[test]
    fn docs_example_parses() {
        let doc = include_str!("../../../docs/repeaters.md");
        let toml = between(doc, "```toml\n", "```").unwrap();
        let r = &toml::from_str::<Repeaters>(toml).unwrap().list[0];
        assert_eq!((r.call.as_str(), r.mhz, r.shift.as_str()), ("W0ABC", 146.94, "-"));
        let short: String = toml.lines().filter(|l| !l.starts_with("tone") && !l.starts_with("modes")).map(|l| format!("{l}\n")).collect();
        assert_eq!(toml::from_str::<Repeaters>(&short).unwrap().list.len(), 1);
    }

    #[test]
    fn parses_tones_shifts_and_air() {
        let kml = [
            placemark("K0ML", "Northglenn", "147.04500+ 123.0", "Yes", 185, -104.987, 39.8856),
            placemark("W0X", "Pueblo", "449.30000- D023", "No", 7, -104.7, 38.2),
            placemark("N0T", "Idaho Springs", "146.94000-", "Unknown", 81, -105.49, 39.68),
            placemark("W0SKY", "Golden", "927.97500s 67.0", "Yes", 18156, -105.237, 39.733),
        ]
        .concat();
        let r = parse_kml(&format!("<Document>\r\n{kml}</Document>"));
        assert_eq!(r.len(), 4);
        assert_eq!((r[0].call.as_str(), r[0].city.as_str(), r[0].mhz, r[0].shift.as_str()), ("K0ML", "Northglenn", 147.045, "+"));
        assert_eq!((r[0].tone.as_str(), r[0].id.as_str(), r[0].lat, r[0].lon), ("123.0", "08-185", 39.8856, -104.987));
        assert_eq!((r[1].tone.as_str(), r[1].on_air), ("D023", false));
        assert_eq!((r[2].tone.as_str(), r[2].shift.as_str(), r[2].on_air), ("", "-", true));
        assert_eq!((r[3].mhz, r[3].shift.as_str()), (927.975, "s"));
    }

    #[test]
    fn parses_the_us_wide_files_description() {
        let kml = "<Placemark>\n<name>KD4HYG</name>\n<visibility>0</visibility>\n\
                   <description><![CDATA[Bay Minette\n  <br>   145.43000- 123.0\n  <br>   On-air: Yes                    <br> \
                   <a href='https://www.repeaterbook.com/repeaters/details.php?state_id=01&ID=31'>Click for Details</a>]]></description>\n\
                   <Point>\n<coordinates>-87.75879669,30.99419975,0</coordinates>\n</Point>\n</Placemark>";
        let r = parse_kml(kml);
        assert_eq!((r[0].city.as_str(), r[0].mhz, r[0].shift.as_str(), r[0].tone.as_str()), ("Bay Minette", 145.43, "-", "123.0"));
        assert_eq!((r[0].id.as_str(), r[0].on_air, r[0].lat), ("01-31", true, 30.99419975));
        let odd = kml.replace("<name>KD4HYG</name>\n", "").replace("145.43000-", "53.25000x") + "<name>Alabama</name>";
        let r = parse_kml(&odd);
        assert_eq!((r[0].call.as_str(), r[0].mhz, r[0].shift.as_str()), ("", 53.25, "s"));
    }

    #[test]
    fn modes_from_file_names() {
        assert_eq!(file_mode("Colorado DMR.kml"), Some("DMR"));
        assert_eq!(file_mode("New Mexico System Fusion (YSF).kml"), Some("Fusion"));
        assert_eq!(file_mode("Colorado All.kml"), None);
        assert_eq!(file_mode("Colorado 70 Centimeters.kml"), None);
        assert_eq!(file_mode("Florida NXDA.kml"), Some("NXDN"));
    }

    #[test]
    fn a_us_wide_file_keeps_each_lists_mode() {
        let one = placemark("K0ML", "Northglenn", "147.04500+ 123.0", "Yes", 185, -104.987, 39.8856);
        let two = placemark("W0X", "Pueblo", "449.30000-", "Yes", 7, -104.7, 38.2);
        let kml = format!(
            "<Document><name>USA</name><Folder><name>Colorado</name>\
             <Document><name>Colorado All.kml</name>{one}{two}</Document>\
             <Document><name>Colorado DMR.kml</name>{two}</Document></Folder></Document>"
        );
        let r = merge(parse_export("doc.kml", &kml));
        assert_eq!(r.len(), 2);
        let (k, w) = (r.iter().find(|r| r.call == "K0ML").unwrap(), r.iter().find(|r| r.call == "W0X").unwrap());
        assert!(k.modes.is_empty());
        assert_eq!(w.modes, ["DMR"]);
    }

    #[test]
    fn a_single_list_file_takes_its_mode_from_the_file_name() {
        let one = placemark("K0ML", "Northglenn", "147.04500+ 123.0", "Yes", 185, -104.987, 39.8856);
        for kml in [one.clone(), format!("<Document><name>export.kml</name>{one}</Document>")] {
            assert_eq!(merge(parse_export("Colorado DMR.kml", &kml))[0].modes, ["DMR"]);
        }
    }

    #[test]
    fn a_state_keeps_only_its_own() {
        let mut r = parse_kml(&placemark("K0ML", "Northglenn", "147.04500+ 123.0", "Yes", 185, -104.987, 39.8856));
        r.extend(parse_kml(&placemark("W4X", "Miami", "147.04500+", "Yes", 12, -80.2, 25.8)));
        r[1].id = "12-12".into();
        let calls: Vec<_> = in_state(&r, "12").map(|r| r.call.as_str()).collect();
        assert_eq!(calls, ["W4X"]);
    }

    #[test]
    fn merge_tags_modes_and_drops_off_air() {
        let all = parse_kml(
            &[
                placemark("NEAR", "Denver", "447.00000- 100.0", "Yes", 1, -104.99, 39.74),
                placemark("FAR", "Grand Junction", "447.00000- 100.0", "Yes", 2, -108.55, 39.06),
                placemark("GONE", "Denver", "146.88000- 88.5", "No", 3, -104.99, 39.74),
                placemark("DIGI", "Boulder", "145.25000- 100.0", "Yes", 4, -105.27, 40.01),
                placemark("SKI", "Steamboat", "146.70000-", "Yes", 5, -106.83, 40.48),
            ]
            .concat(),
        );
        let dmr = all.iter().filter(|r| r.call == "DIGI").cloned().collect();
        let r = merge(vec![(None, all), (Some("DMR"), dmr)]);
        let calls: Vec<_> = r.iter().map(|r| r.call.as_str()).collect();
        assert_eq!(calls, ["DIGI", "SKI", "NEAR", "FAR"]);
        assert_eq!(r[0].modes, ["DMR"]);
        let denver = (39.74, -104.99);
        let calls = |l: Vec<Repeater>| l.iter().map(|r| r.call.clone()).collect::<Vec<_>>();
        assert_eq!(calls(nearby(&r, Some(denver), 400.0)), ["DIGI", "SKI", "NEAR"]);
        assert_eq!(calls(nearby(&r, Some(denver), 50.0)), ["DIGI", "NEAR"]);
        assert_eq!(calls(nearby(&r, None, f64::INFINITY)), ["DIGI", "SKI", "NEAR"]);
        let mut twin = r[0].clone();
        twin.call = "TWIN".into();
        let both: Vec<_> = r.into_iter().chain([twin]).collect();
        assert_eq!(calls(nearby(&both, Some(denver), 400.0)).len(), 3, "one per output frequency");
        assert_eq!(calls(within(&both, denver, 400.0)).len(), both.len(), "the map keeps every one");
        assert!(calls(within(&both, denver, 50.0)).len() < both.len());
    }

    #[test]
    fn the_users_own_entry_wins() {
        let own = parse_kml(&placemark("K0ML", "Northglenn", "147.04500+ 123.0", "Yes", 185, -104.987, 39.8856));
        let extra = parse_kml(
            &[
                placemark("K0ML", "Denver", "147.04500+", "Yes", 1, -104.99, 39.74),
                placemark("W0X", "Pueblo", "147.04500+", "Yes", 2, -104.7, 38.2),
                placemark("W0Y", "Denver", "146.94000-", "Yes", 3, -104.99, 39.74),
            ]
            .concat(),
        );
        let r = combine(own, extra.clone());
        assert_eq!(r.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["08-185", "08-2", "08-3"]);
        assert_eq!(combine(vec![], extra).len(), 3);
    }

    #[test]
    fn file_round_trips() {
        let list = parse_kml(&placemark("K0ML", "Northglenn", "147.04500+ 123.0", "Yes", 185, -104.987, 39.8856));
        let text = toml::to_string(&Repeaters { list: list.clone() }).unwrap();
        let back: Repeaters = toml::from_str(&text).unwrap();
        assert_eq!(back.list[0].call, "K0ML");
        assert_eq!(back.list[0].mhz, 147.045);
        assert!(!back.list[0].on_air, "on_air is only for the converter");
    }
}
