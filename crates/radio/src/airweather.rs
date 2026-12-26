//! Airport weather for the local maps: the newest report (METAR) of each airport in an area, from NOAA's Aviation Weather
//! Center. Worldwide, no key. Nothing is kept on disk. Best effort.

use crate::rain::{checked, curl};
use anyhow::{Context, Result};
use serde_json::Value;

const URL: &str = "https://aviationweather.gov/api/data/metar";

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct AirportWeather {
    pub icao: String,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// when it was seen, unix seconds
    pub at: i64,
    /// where the wind comes from, degrees; null when it varies, is calm or was not reported
    pub wind_deg: Option<f64>,
    pub wind_kt: Option<f64>,
    pub gust_kt: Option<f64>,
    /// the lowest cloud that covers more than half of the sky, feet over the airport
    pub cloud_ft: Option<f64>,
    pub fog: bool,
    /// how far one sees, statute miles, as reported: "3", "10+"
    pub sees_mi: Option<String>,
}

/// One report; None without a place or a time. Every other part can be missing.
fn read(m: &Value) -> Option<AirportWeather> {
    let num = |k: &str| m[k].as_f64();
    let wind_kt = num("wspd");
    let layers = m["clouds"].as_array().map(Vec::as_slice).unwrap_or_default();
    let icao = m["icaoId"].as_str()?.to_string();
    Some(AirportWeather {
        // "San Juan/Marin Intl, PR, US"
        name: m["name"].as_str().and_then(|n| n.split(',').next()).map(str::trim).filter(|n| !n.is_empty()).unwrap_or(&icao).to_string(),
        icao,
        lat: num("lat")?,
        lon: num("lon")?,
        at: m["obsTime"].as_i64()?,
        wind_deg: num("wdir").filter(|_| wind_kt.is_some_and(|k| k > 0.0)),
        wind_kt,
        gust_kt: num("wgst"),
        cloud_ft: layers.iter().filter(|l| matches!(l["cover"].as_str(), Some("BKN" | "OVC" | "OVX"))).filter_map(|l| l["base"].as_f64()).reduce(f64::min),
        // not MIFG, BCFG or VCFG: shallow, in patches, or near by
        fog: m["wxString"].as_str().is_some_and(|w| w.split_whitespace().any(|w| matches!(w, "FG" | "FZFG"))),
        sees_mi: match &m["visib"] {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        },
    })
}

/// The answer's reports. An empty one means no airport there; a wifi login page is an error.
fn parse(body: &[u8]) -> Result<Vec<AirportWeather>> {
    if body.is_empty() {
        return Ok(Vec::new());
    }
    let all: Vec<Value> = serde_json::from_slice(body).context("not airport reports")?;
    Ok(all.iter().filter_map(read).collect())
}

/// The newest reports in a box: degrees west, south, east, north.
pub fn airport_weather(area: [f64; 4]) -> Result<Vec<AirportWeather>> {
    let [west, south, east, north] = checked(area)?;
    let (west, east) = (west.max(-180.0), east.min(180.0));
    parse(&curl(&format!("{URL}?bbox={south:.3},{west:.3},{north:.3},{east:.3}&format=json"))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_full_report() {
        let r = parse(br#"[{"icaoId":"TJSJ","obsTime":1798246800,"wdir":110,"wspd":15,"wgst":24,"visib":"10+","wxString":"-RA BR","lat":18.43,"lon":-66.01,
            "name":"San Juan/Marin Intl, PR, US","clouds":[{"cover":"FEW","base":900},{"cover":"OVC","base":2500},{"cover":"BKN","base":1200}]}]"#).unwrap();
        assert_eq!(r, [AirportWeather { icao: "TJSJ".into(), name: "San Juan/Marin Intl".into(), lat: 18.43, lon: -66.01, at: 1798246800, wind_deg: Some(110.0), wind_kt: Some(15.0), gust_kt: Some(24.0), cloud_ft: Some(1200.0), fog: false, sees_mi: Some("10+".into()) }]);
    }

    #[test]
    fn takes_reports_with_parts_missing() {
        // variable wind, fog, sky not seen; then one with nothing but its place; then one without a place
        let r = parse(br#"[{"icaoId":"LFBL","obsTime":1,"wdir":"VRB","wspd":2,"visib":0.31,"wxString":"FG","lat":45.9,"lon":1.2,"clouds":[]},
            {"icaoId":"TNCE","obsTime":1,"lat":17.5,"lon":-63,"wdir":null},{"icaoId":"XXXX","obsTime":1}]"#).unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!((r[0].wind_deg, r[0].wind_kt, r[0].fog, r[0].sees_mi.as_deref()), (None, Some(2.0), true, Some("0.31")));
        assert_eq!((r[1].name.as_str(), r[1].wind_kt, r[1].cloud_ft, r[1].fog), ("TNCE", None, None, false));
    }

    #[test]
    fn calm_has_no_direction_and_shallow_fog_is_none() {
        let r = parse(br#"[{"icaoId":"A","obsTime":1,"wdir":0,"wspd":0,"wxString":"MIFG","lat":1,"lon":1}]"#).unwrap();
        assert_eq!((r[0].wind_deg, r[0].fog), (None, false));
    }

    #[test]
    fn no_airports_is_no_error_but_a_login_page_is() {
        assert!(parse(b"").unwrap().is_empty());
        assert!(parse(b"<html>Welcome aboard. Buy wifi</html>").is_err());
        assert!(airport_weather([5.0, 0.0, -5.0, 1.0]).is_err());
    }

    /// Needs the network: `cargo test -p radio --release live_airport_weather -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_airport_weather() {
        let r = airport_weather([-68.0, 17.0, -62.0, 20.0]).unwrap();
        println!("{r:#?}");
        assert!(!r.is_empty());
    }
}
