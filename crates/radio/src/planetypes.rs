//! The type of every aircraft (B738, C172) by its address: a plane does not send it. An optional download in Settings,
//! straight from tar1090-db. No licence is stated for that list, so it is never put in this repository or the app
//! (issue "Airplanes: draw each kind of plane, in its airline's colours" (#109)).
//! Kept as lines of `LINE` bytes in address order, so a lookup reads a few lines of the file and holds nothing in memory.
use crate::harbour::state_dir;
use crate::terrain::{write_atomic, USER_AGENT};
use anyhow::{bail, Context, Result};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;

const LIST: &str = "https://raw.githubusercontent.com/wiedehopf/tar1090-db/csv/aircraft.csv.gz";
/// "A05DBA B738\n"; a shorter type is filled with spaces.
const LINE: usize = 12;
/// Fewer aircraft than this is not the list (it had about 500,000 on 2026-12-24).
const LEAST: usize = 100_000;

fn path() -> Option<PathBuf> {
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
    path().map_or_else(HashMap::new, |p| types_in(&p, icaos))
}

/// Downloads the list, keeps it, and returns how many aircraft it has.
pub fn get() -> Result<usize> {
    let out = Command::new("curl").args(["-sfL", "--connect-timeout", "10", "--max-time", "300", "-A", USER_AGENT, LIST]).output().context("running curl")?;
    if !out.status.success() {
        bail!("could not download {LIST}");
    }
    let mut csv = Vec::new();
    flate2::read::MultiGzDecoder::new(&out.stdout[..]).read_to_end(&mut csv).context("not the aircraft list")?;
    let lines = reduce(&String::from_utf8_lossy(&csv));
    let rows = lines.len() / LINE;
    if rows < LEAST {
        bail!("not the aircraft list");
    }
    write_atomic(&path().context("no state directory")?, &lines)?;
    Ok(rows)
}

pub fn remove() -> Result<()> {
    match std::fs::remove_file(path().context("no state directory")?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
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
    fn no_list_is_no_types() {
        let p = Path::new("/nonexistent/plane-types.txt");
        assert_eq!(count(p), 0);
        assert!(types_in(p, &["A05DBA".into()]).is_empty());
    }
}
