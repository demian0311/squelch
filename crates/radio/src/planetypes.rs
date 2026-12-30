//! The type of every aircraft (B738, C172) by its address: a plane does not send it. An optional download in Settings,
//! straight from tar1090-db. No licence is stated for that list, so it is never put in this repository or the app
//! (issue "Airplanes: draw each kind of plane, in its airline's colours" (#109)).
//! Kept as lines of `LINE` bytes in address order, so a lookup reads a few lines of the file and holds nothing in memory.
//! Name, year and owner go in a second file, lines in address order too (issue "Airplanes: a plane the lookup does not know
//! shows almost nothing" (#141)).
use crate::harbour::state_dir;
use crate::terrain::write_atomic;
use anyhow::{bail, Context, Result};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

const LIST: &str = "https://raw.githubusercontent.com/wiedehopf/tar1090-db/csv/aircraft.csv.gz";
/// "A05DBA B738\n"; a shorter type is filled with spaces.
const LINE: usize = 12;
/// Fewer aircraft than this is not the list (it had about 500,000 on 2026-12-24).
const LEAST: usize = 100_000;

pub(crate) fn path() -> Option<PathBuf> {
    Some(state_dir()?.join("plane-types.txt"))
}

/// "A05DBA;N12216;B738;…" as our lines, in address order. Aircraft without a type are left out.
fn reduce(csv: &str) -> Vec<u8> {
    let mut rows: Vec<(&str, &str)> = csv
        .lines()
        .filter_map(|l| {
            let mut f = l.split(';');
            let (icao, kind) = (f.next()?, f.nth(1)?);
            let good = icao.len() == 6 && icao.bytes().all(|b| matches!(b, b'0'..=b'9' | b'A'..=b'F'));
            (good && (1..=4).contains(&kind.len()) && kind.bytes().all(|b| b.is_ascii_alphanumeric())).then_some((icao, kind))
        })
        .collect();
    rows.sort_unstable();
    rows.dedup_by_key(|r| r.0);
    rows.iter().flat_map(|(i, k)| format!("{i} {k:<4}\n").into_bytes()).collect()
}

/// What the list says about one aircraft beside its type; an empty field is not known.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Facts {
    pub registration: String,
    /// "Boeing 737-800"
    pub name: String,
    /// The year it was built.
    pub year: String,
    pub owner: String,
}

fn facts_path() -> Option<PathBuf> {
    Some(state_dir()?.join("plane-facts.txt"))
}

/// The same list as "A05DBA\tN12216\tBOEING 737-800\t1998\tUNITED AIRLINES INC", in address order. Aircraft with only a
/// registration are left out.
fn reduce_facts(csv: &str) -> Vec<u8> {
    let mut rows: Vec<(&str, String)> = csv
        .lines()
        .filter(|l| !l.contains('\t'))
        .filter_map(|l| {
            let f: Vec<&str> = l.split(';').collect();
            let &[icao, reg, _, _, name, year, owner, ..] = &f[..] else { return None };
            let good = icao.len() == 6 && icao.bytes().all(|b| matches!(b, b'0'..=b'9' | b'A'..=b'F'));
            // "Miscode - VARIOUS": the address was sent by the wrong aircraft
            let owner = if owner.starts_with("Miscode") { "" } else { owner };
            (good && !(name.is_empty() && year.is_empty() && owner.is_empty())).then(|| (icao, format!("{icao}\t{reg}\t{name}\t{year}\t{owner}\n")))
        })
        .collect();
    rows.sort_unstable();
    rows.dedup_by_key(|r| r.0);
    rows.into_iter().flat_map(|r| r.1.into_bytes()).collect()
}

/// "BOEING" as "Boeing"; short words (LLC, ATR, US) and words with digits or small letters stay.
fn calm(s: &str) -> String {
    s.split(' ')
        .map(|w| {
            let letters = w.trim_end_matches([',', '.']);
            let shout = !letters.is_empty() && letters.bytes().all(|b| b.is_ascii_uppercase());
            if shout && (letters.len() > 3 || matches!(letters, "AIR" | "INC" | "CO" | "OF" | "AND" | "THE")) {
                format!("{}{}", &w[..1], w[1..].to_ascii_lowercase())
            } else {
                w.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn facts_line(l: &str) -> Option<Facts> {
    let mut f = l.trim_end_matches('\n').split('\t').skip(1);
    let (registration, name, year, owner) = (f.next()?.to_string(), f.next()?, f.next()?.to_string(), f.next()?);
    // the list writes "AIRBUS A-330-900"
    Some(Facts { registration, name: calm(name).replace("Airbus A-", "Airbus A"), year, owner: calm(owner) })
}

fn facts_in(path: &Path, icao: &str) -> Option<Facts> {
    let mut f = BufReader::new(File::open(path).ok()?);
    let (mut lo, mut hi) = (0, f.get_ref().metadata().ok()?.len());
    let mut line = Vec::new();
    // `lo` is always the start of a line; the lines differ in length, so the middle is moved on to the next start
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let mut at = lo;
        if mid > lo {
            f.seek(SeekFrom::Start(mid - 1)).ok()?;
            line.clear();
            at = mid - 1 + f.read_until(b'\n', &mut line).ok()? as u64;
        }
        if at >= hi {
            // no line starts in the upper half
            hi = mid;
            continue;
        }
        f.seek(SeekFrom::Start(at)).ok()?;
        line.clear();
        let len = f.read_until(b'\n', &mut line).ok()? as u64;
        match line.get(..6)?.cmp(icao.as_bytes()) {
            std::cmp::Ordering::Equal => return facts_line(&String::from_utf8_lossy(&line)),
            std::cmp::Ordering::Less => lo = at + len,
            std::cmp::Ordering::Greater => hi = mid,
        }
    }
    None
}

/// Name, year and owner of this aircraft; None without the list, or with one saved before 2026-12-27.
pub fn facts(icao: &str) -> Option<Facts> {
    facts_in(&facts_path()?, &icao.to_ascii_uppercase())
}

/// How many aircraft the saved list has; 0 without one.
fn count(path: &Path) -> usize {
    let size = std::fs::metadata(path).map_or(0, |m| m.len() as usize);
    if size % LINE == 0 { size / LINE } else { 0 }
}

pub fn saved() -> usize {
    path().map_or(0, |p| count(&p))
}

fn find(f: &mut File, rows: usize, icao: &str) -> Option<String> {
    let (mut lo, mut hi) = (0, rows);
    let mut line = [0u8; LINE];
    while lo < hi {
        let mid = (lo + hi) / 2;
        f.seek(SeekFrom::Start((mid * LINE) as u64)).ok()?;
        f.read_exact(&mut line).ok()?;
        match line[..6].cmp(icao.as_bytes()) {
            std::cmp::Ordering::Equal => return Some(std::str::from_utf8(&line[7..11]).ok()?.trim_end().to_string()),
            std::cmp::Ordering::Less => lo = mid + 1,
            std::cmp::Ordering::Greater => hi = mid,
        }
    }
    None
}

fn types_in(path: &Path, icaos: &[String]) -> HashMap<String, String> {
    let rows = count(path);
    let Ok(mut f) = File::open(path) else { return HashMap::new() };
    icaos.iter().filter_map(|i| Some((i.clone(), find(&mut f, rows, &i.to_ascii_uppercase())?))).collect()
}

/// The types of these aircraft; one the list does not have is left out.
pub fn types(icaos: &[String]) -> HashMap<String, String> {
    #[allow(unused_mut)]
    let mut found = path().map_or_else(HashMap::new, |p| types_in(&p, icaos));
    #[cfg(feature = "demo")]
    found.extend(icaos.iter().filter_map(|i| Some((i.clone(), crate::demo::plane_type(i)?.to_string()))));
    found
}

/// Downloads the list, keeps it, and returns how many aircraft it has.
pub fn get() -> Result<usize> {
    let gz = crate::net::insist(LIST, 300).with_context(|| format!("could not download {LIST}"))?;
    let mut csv = Vec::new();
    flate2::read::MultiGzDecoder::new(&gz[..]).read_to_end(&mut csv).context("not the aircraft list")?;
    let csv = String::from_utf8_lossy(&csv);
    let lines = reduce(&csv);
    let rows = lines.len() / LINE;
    if rows < LEAST {
        bail!("not the aircraft list");
    }
    write_atomic(&facts_path().context("no state directory")?, &reduce_facts(&csv))?;
    write_atomic(&path().context("no state directory")?, &lines)?;
    Ok(rows)
}

pub fn remove() -> Result<()> {
    for p in [path(), facts_path()] {
        match std::fs::remove_file(p.context("no state directory")?) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_aircraft_it_kept_and_no_other() {
        // rows of aircraft.csv, 2026-12-24, out of order on purpose
        let csv = "A05DBA;N12216;B738;00;BOEING 737-800;1998;UNITED AIRLINES INC;\n000001;;;10;;;Miscode - VARIOUS;\nA82495;N6236J;P28A;00;;;;\n\
                   A59689;N45941;C152;0001;CESSNA 152;1978;G&M AIRCRAFT INC;\nABCDEF;;J3;00;;;;\nnonsense\n";
        let lines = reduce(csv);
        assert_eq!(lines.len(), 4 * LINE);
        let p = std::env::temp_dir().join(format!("squelch-planetypes-{}", std::process::id()));
        std::fs::write(&p, &lines).unwrap();
        let ask: Vec<String> = ["a05dba", "A59689", "A82495", "ABCDEF", "000001", "FFFFFF", ""].map(String::from).to_vec();
        let got = types_in(&p, &ask);
        std::fs::remove_file(&p).unwrap();
        assert_eq!(got.len(), 4);
        assert_eq!((got["a05dba"].as_str(), got["A59689"].as_str(), got["A82495"].as_str(), got["ABCDEF"].as_str()), ("B738", "C152", "P28A", "J3"));
    }

    #[test]
    fn finds_name_year_and_owner_of_every_aircraft_it_kept() {
        // rows of aircraft.csv, 2026-12-27, out of order on purpose
        let csv = "A7EF16;N610DN;A21N;00;AIRBUS A-321neo;2026;DELTA AIR LINES INC, DEPT 595;\n3C7A49;D-ANRI;A339;00;AIRBUS A-330-900;;;\n\
                   000001;;;10;;;Miscode - VARIOUS;\nABCDEF;N1;J3;00;;;;\nA28BB8;N263SF;C172;00;;2025;AB PROP PLANE I LLC;\nnonsense\n";
        let mut all = csv.to_string();
        for i in 0..500 {
            all += &format!("B{i:05X};R{i};B738;00;{};;;\n", "N".repeat(1 + i % 37));
        }
        let p = std::env::temp_dir().join(format!("squelch-planefacts-{}", std::process::id()));
        std::fs::write(&p, reduce_facts(&all)).unwrap();
        let every = (0..500).all(|i| facts_in(&p, &format!("B{i:05X}")).is_some_and(|f| f.registration == format!("R{i}")));
        let got = ["3C7A49", "A7EF16", "A28BB8", "ABCDEF", "000001", "000000", "FFFFFF", "A28BB9"].map(|i| facts_in(&p, i));
        std::fs::remove_file(&p).unwrap();
        assert!(every);
        let f = |r: &str, n: &str, y: &str, o: &str| Some(Facts { registration: r.into(), name: n.into(), year: y.into(), owner: o.into() });
        assert_eq!(got[0], f("D-ANRI", "Airbus A330-900", "", ""));
        assert_eq!(got[1], f("N610DN", "Airbus A321neo", "2026", "Delta Air Lines Inc, Dept 595"));
        assert_eq!(got[2], f("N263SF", "", "2025", "AB Prop Plane I LLC"));
        assert!(got[3..].iter().all(Option::is_none));
    }

    #[test]
    fn no_list_is_no_types() {
        let p = Path::new("/nonexistent/plane-types.txt");
        assert_eq!(count(p), 0);
        assert!(types_in(p, &["A05DBA".into()]).is_empty());
    }
}
