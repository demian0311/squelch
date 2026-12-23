//! Harbour map tiles for the Ships map: OpenFreeMap vector tiles (OpenStreetMap data, no key), kept on disk so a place
//! seen once draws with no network. And `data/harbours.json` of this repository, ports to download in Settings before a trip.
//! Their terms (https://openfreemap.org/tos/, read 2026-12-22): our own User-Agent, at most 4 requests at once, and no
//! collecting tiles in bulk; so only what the map shows is fetched.

use crate::terrain::{prune, read_used, write_atomic, MAX_AGE, USER_AGENT};
use anyhow::{bail, Context, Result};
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const TILEJSON: &str = "https://tiles.openfreemap.org/planet";
pub const MAX_ZOOM: u8 = 14;
/// About 20 KB each.
pub const MAX_TILES: usize = 6000;
/// The address of the tiles names a dated build, so it is asked for again after this.
const ADDRESS_FOR: Duration = Duration::from_secs(6 * 3600);
/// After a failed connection nothing is asked for this long: at sea every tile would wait for its own timeout.
const QUIET_FOR: Duration = Duration::from_secs(60);

static ADDRESS: Mutex<Option<(Instant, String)>> = Mutex::new(None);
static FAILED: Mutex<Option<Instant>> = Mutex::new(None);

/// The ports to download, written by `ui/scripts/harbours.py`. A new layout takes a new name: old apps read this one.
const PORTS: &str = "https://raw.githubusercontent.com/demian0311/squelch/main/data/harbours.json";

/// Beside the logs, not in the cache folder: macOS may empty a cache, and at sea it cannot be filled again.
pub(crate) fn state_dir() -> Option<PathBuf> {
    Some(dirs::state_dir().or_else(dirs::data_local_dir)?.join("squelch"))
}

fn dir() -> Option<PathBuf> {
    Some(state_dir()?.join("harbour-tiles"))
}

fn curl(url: &str) -> Result<Vec<u8>> {
    let out = Command::new("curl").args(["-sfL", "--compressed", "--connect-timeout", "6", "--max-time", "20", "-A", USER_AGENT, url]).output().context("running curl")?;
    // 22: the server answered with an error, so there is a network
    if !out.status.success() && out.status.code() != Some(22) {
        *FAILED.lock().unwrap() = Some(Instant::now());
    }
    if !out.status.success() {
        bail!("could not download {url}");
    }
    Ok(out.stdout)
}

/// The tile address in a TileJSON answer; None for anything else, such as a ship's wifi login page.
fn address_in(json: &[u8]) -> Option<String> {
    let v: serde_json::Value = serde_json::from_slice(json).ok()?;
    let t = v["tiles"][0].as_str()?;
    (t.starts_with("https://") && ["{z}", "{x}", "{y}"].iter().all(|k| t.contains(k))).then(|| t.to_string())
}

fn address() -> Result<String> {
    let mut a = ADDRESS.lock().unwrap();
    if let Some((when, url)) = a.as_ref() {
        if when.elapsed() < ADDRESS_FOR {
            return Ok(url.clone());
        }
    }
    // the first of several callers may have failed while this one waited for the lock
    quiet()?;
    let Some(url) = address_in(&curl(TILEJSON)?) else {
        *FAILED.lock().unwrap() = Some(Instant::now());
        bail!("no tile address");
    };
    *a = Some((Instant::now(), url.clone()));
    Ok(url)
}

fn quiet() -> Result<()> {
    if FAILED.lock().unwrap().is_some_and(|t| t.elapsed() < QUIET_FOR) {
        bail!("no network a moment ago");
    }
    Ok(())
}

/// A vector tile starts with a layer: field 3, length-delimited. A login page starts with `<`.
fn is_tile(data: &[u8]) -> bool {
    data.first() == Some(&0x1a)
}

/// The tile's bytes, from disk or else downloaded once.
pub fn tile(z: u8, x: u32, y: u32) -> Result<Vec<u8>> {
    if z > MAX_ZOOM || x >= 1 << z || y >= 1 << z {
        bail!("no tile {z}/{x}/{y}");
    }
    let dir = dir().context("no state directory")?;
    let path = dir.join(z.to_string()).join(x.to_string()).join(format!("{y}.pbf"));
    if let Some(data) = read_used(&path) {
        return Ok(data);
    }
    quiet()?;
    let url = address()?.replace("{z}", &z.to_string()).replace("{x}", &x.to_string()).replace("{y}", &y.to_string());
    let data = curl(&url)?;
    if !is_tile(&data) {
        bail!("not a map tile: {url}");
    }
    write_atomic(&path, &data)?;
    prune(&dir, MAX_TILES, MAX_AGE);
    Ok(data)
}

/// The tile in base64 for the page, or None when it cannot be had.
pub fn tile_base64(z: u8, x: u32, y: u32) -> Option<String> {
    Some(crate::hd::base64(&tile(z, x, y).ok()?))
}

fn ports_path() -> Option<PathBuf> {
    Some(dir()?.with_file_name("harbours.json"))
}

fn is_ports(data: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(data).is_ok_and(|v| v["format"] == 1 && v["ports"].as_array().is_some_and(|p| !p.is_empty()))
}

/// The ports downloaded earlier, as the page's JSON; None when there are none.
pub fn ports() -> Option<String> {
    let data = std::fs::read(ports_path()?).ok()?;
    is_ports(&data).then(|| String::from_utf8(data).ok()).flatten()
}

/// Downloads the ports, keeps them, and returns them.
pub fn get_ports() -> Result<String> {
    let data = curl(PORTS)?;
    if !is_ports(&data) {
        bail!("the answer was not the harbour maps");
    }
    write_atomic(&ports_path().context("no state directory")?, &data)?;
    Ok(String::from_utf8(data)?)
}

pub fn remove_ports() -> Result<()> {
    match std::fs::remove_file(ports_path().context("no state directory")?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_tile_address_and_nothing_else() {
        assert_eq!(address_in(br#"{"tiles":["https://t.example/1/{z}/{x}/{y}.pbf"]}"#).unwrap(), "https://t.example/1/{z}/{x}/{y}.pbf");
        assert!(address_in(b"<html>Welcome aboard</html>").is_none());
        assert!(address_in(br#"{"tiles":[]}"#).is_none());
        assert!(address_in(br#"{"tiles":["http://t.example/{z}/{x}/{y}"]}"#).is_none());
    }

    #[test]
    fn takes_the_ports_file_of_this_repository_and_nothing_else() {
        assert!(is_ports(include_bytes!("../../../data/harbours.json")));
        assert!(!is_ports(b"<html>Welcome aboard</html>"));
        assert!(!is_ports(br#"{"format":1,"ports":[]}"#));
        assert!(!is_ports(br#"{"format":2,"ports":[{}]}"#));
    }

    #[test]
    fn refuses_a_login_page_and_tiles_that_do_not_exist() {
        assert!(is_tile(&[0x1a, 0x05]));
        assert!(!is_tile(b"<html>"));
        assert!(!is_tile(b""));
        assert!(tile(15, 0, 0).is_err());
        assert!(tile(3, 8, 0).is_err());
    }
}
