//! Rain radar for the local maps: NOAA's quality-checked mosaics over WMS (no key, no fee), one PNG for the area asked for.
//! It reaches as far as US radars do. Nothing is kept on disk: a new picture comes every few minutes. Best effort.

use crate::terrain::USER_AGENT;
use anyhow::{bail, Context, Result};
use std::process::Command;

const URL: &str = "https://opengeo.ncep.noaa.gov/geoserver";
/// Each mosaic and the box it covers, degrees west, south, east, north (from its capabilities, read 2026-12-25).
const MOSAICS: [(&str, [f64; 4]); 5] = [
    ("conus", [-130.0, 20.0, -60.0, 55.0]),
    ("carib", [-90.0, 10.0, -60.0, 25.0]),
    ("alaska", [-176.0, 50.0, -126.0, 72.0]),
    ("hawaii", [-164.0, 15.0, -151.0, 26.0]),
    ("guam", [140.0, 9.0, 150.0, 18.0]),
];
/// The picture's size, px: twice as wide as high, as the maps' ground pictures are (`lib/ground.ts`).
const SIZE: [u32; 2] = [1600, 800];

#[derive(serde::Serialize)]
pub struct Rain {
    /// when the radar saw it, ISO 8601; the older one of two mosaics, null out of their reach
    pub at: Option<String>,
    /// PNG data URLs that all cover the whole area; none where no US radar reaches
    pub pictures: Vec<String>,
}

fn mosaics([west, south, east, north]: [f64; 4]) -> impl Iterator<Item = &'static str> {
    MOSAICS.iter().filter(move |(_, b)| west < b[2] && east > b[0] && south < b[3] && north > b[1]).map(|(name, _)| *name)
}

pub(crate) fn curl(url: &str) -> Result<Vec<u8>> {
    let out = Command::new("curl").args(["-sfL", "--compressed", "--connect-timeout", "6", "--max-time", "20", "-A", USER_AGENT, url]).output().context("running curl")?;
    if !out.status.success() {
        bail!("could not download {url}");
    }
    Ok(out.stdout)
}

/// The newest picture's time in a mosaic's capabilities; None for anything else, such as a wifi login page.
fn newest(capabilities: &str) -> Option<String> {
    let extent = &capabilities[capabilities.find("<Extent name=\"time\"")?..];
    let extent = &extent[..extent.find('>')?];
    let at = extent.split_once("default=\"")?.1.split_once('"')?.0;
    (at.starts_with("20") && at.ends_with('Z') && at.bytes().all(|b| b.is_ascii_digit() || b"-:.TZ".contains(&b))).then(|| at.to_string())
}

fn picture(name: &str, [west, south, east, north]: [f64; 4]) -> Result<(String, String)> {
    let base = format!("{URL}/{name}/{name}_bref_qcd/ows?service=WMS&version=1.1.1");
    let at = newest(&String::from_utf8_lossy(&curl(&format!("{base}&request=GetCapabilities"))?)).context("no radar time")?;
    let [w, h] = SIZE;
    let png = curl(&format!(
        "{base}&request=GetMap&layers={name}_bref_qcd&srs=EPSG:4326&bbox={west:.5},{south:.5},{east:.5},{north:.5}&width={w}&height={h}&format=image/png&transparent=true&time={at}"
    ))?;
    if !png.starts_with(b"\x89PNG") {
        bail!("the radar answer was not a picture");
    }
    Ok((at, crate::hd::data_url(&png).context("not a picture")?))
}

/// The box, if it is one.
pub(crate) fn checked(area: [f64; 4]) -> Result<[f64; 4]> {
    let [west, south, east, north] = area;
    if !area.iter().all(|v| v.is_finite()) || west >= east || south >= north {
        bail!("no such area");
    }
    Ok(area)
}

/// The newest radar over a box: degrees west, south, east, north. A mosaic that does not answer fails the whole, or its
/// part would look dry.
pub fn rain(area: [f64; 4]) -> Result<Rain> {
    checked(area)?;
    let mut got = std::thread::scope(|s| {
        let all: Vec<_> = mosaics(area).map(|name| s.spawn(move || picture(name, area))).collect();
        all.into_iter().map(|t| t.join().unwrap_or_else(|_| bail!("radar thread"))).collect::<Result<Vec<_>>>()
    })?;
    got.sort();
    Ok(Rain { at: got.first().map(|(at, _)| at.clone()), pictures: got.into_iter().map(|(_, p)| p).collect() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_the_mosaics_the_area_touches() {
        let of = |a| mosaics(a).collect::<Vec<_>>();
        assert_eq!(of([-72.4, 42.4, -65.2, 46.2]), ["conus"]);
        assert_eq!(of([-80.0, 18.0, -70.0, 27.0]), ["conus", "carib"]);
        assert_eq!(of([-5.0, 48.0, 5.0, 53.0]), [""; 0]);
    }

    #[test]
    fn reads_the_time_and_refuses_a_login_page() {
        let xml = r#"<Layer><Extent name="time" default="2026-12-25T20:07:57Z" nearestValue="1">2026-12-25T18:10:00.000Z</Extent></Layer>"#;
        assert_eq!(newest(xml).as_deref(), Some("2026-12-25T20:07:57Z"));
        assert_eq!(newest("<html>Welcome aboard. Buy wifi</html>"), None);
        assert_eq!(newest(r#"<Extent name="time" default="2026&x=1Z">"#), None);
    }

    #[test]
    fn refuses_a_box_that_is_none() {
        assert!(rain([5.0, 0.0, -5.0, 1.0]).is_err());
        assert!(rain([f64::NAN, 0.0, 1.0, 1.0]).is_err());
    }

    /// Needs the network: `cargo test -p radio --release live_rain -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_rain() {
        let r = rain([-80.0, 18.0, -70.0, 27.0]).unwrap();
        println!("{:?} {:?}", r.at, r.pictures.iter().map(String::len).collect::<Vec<_>>());
        assert_eq!(r.pictures.len(), 2);
    }
}
