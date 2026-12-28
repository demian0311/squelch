//! A free photo of one aircraft, from its own category on Wikimedia Commons ("D-ANRI (aircraft)"), with who took it and
//! under which licence: both must be shown with it. Asked when an opened plane has no photo yet, kept in
//! `~/.cache/squelch/photos/`. Issue "Airplanes: airline colours are typed in by hand, so most airlines are grey" (#144).
use crate::terrain::write_atomic;
use serde::{Deserialize, Serialize};
use std::process::Command;
use std::time::Duration;

const API: &str = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT: &str = "squelch (https://github.com/demian0311/squelch)";
/// An answer is asked for again after this: a plane without a photo may have one by then.
const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 3600);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct PlanePhoto {
    /// A small picture as a data URL; the page may only show images that come with it.
    pub photo: String,
    pub by: String,
    /// "CC BY-SA 2.0"
    pub licence: String,
    /// The photo's page, with the full licence.
    pub page: String,
}

fn valid(registration: &str) -> bool {
    (3..=10).contains(&registration.len()) && registration.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-')
}

/// The words of a bit of HTML: the author is often a link.
fn words(html: &str) -> String {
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
    for (code, c) in [("&quot;", "\""), ("&#039;", "'"), ("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&amp;", "&")] {
        out = out.replace(code, c);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The first year in a date as people write it ("2023-08-17 12:01", "17 August 2023").
fn year(date: &str) -> u16 {
    date.split(|c: char| !c.is_ascii_digit()).filter(|n| n.len() == 4).filter_map(|n| n.parse().ok()).find(|y| (1950..2100).contains(y)).unwrap_or(0)
}

/// The best photo in Commons' answer and where its small picture is. None: it has none that may be shown.
/// A title that names the plane goes first (others can be of a full apron), then the newest: planes are repainted.
fn best(body: &serde_json::Value, registration: &str) -> Option<(PlanePhoto, String)> {
    body.pointer("/query/pages")?
        .as_object()?
        .values()
        .filter_map(|p| {
            let info = p.pointer("/imageinfo/0")?;
            let meta = |k: &str| words(info.pointer(&format!("/extmetadata/{k}/value")).and_then(|v| v.as_str()).unwrap_or(""));
            let (by, licence) = (meta("Artist"), meta("LicenseShortName"));
            // no name to give: only a work free of any condition can be shown
            if licence.is_empty() || (by.is_empty() && !licence.starts_with("CC0") && licence != "Public domain") {
                return None;
            }
            let title = p.get("title")?.as_str()?;
            let photo = PlanePhoto { photo: String::new(), by, licence, page: info.get("descriptionurl")?.as_str()?.to_string() };
            Some(((title.contains(registration), year(&meta("DateTimeOriginal")), title.to_string()), photo, info.get("thumburl")?.as_str()?.to_string()))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, photo, thumb)| (photo, thumb))
}

fn curl(args: &[&str]) -> Option<Vec<u8>> {
    let out = Command::new("curl").args(["-sfL", "--max-time", "15", "-A", USER_AGENT]).args(args).output().ok()?;
    out.status.success().then_some(out.stdout)
}

/// None when there is no photo, or no network.
pub fn lookup(registration: &str) -> Option<PlanePhoto> {
    if !valid(registration) {
        return None;
    }
    let path = dirs::cache_dir()?.join("squelch").join("photos").join(format!("{registration}.json"));
    let fresh = std::fs::metadata(&path).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().map_or(true, |a| a < MAX_AGE));
    if let Some(kept) = std::fs::read(&path).ok().filter(|_| fresh).and_then(|b| serde_json::from_slice::<Option<PlanePhoto>>(&b).ok()) {
        return kept;
    }
    let category = format!("gcmtitle=Category:{registration} (aircraft)");
    let body = curl(&[
        "-G", API, "--data-urlencode", &category,
        "-d", "action=query&format=json&generator=categorymembers&gcmtype=file&gcmlimit=30&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=330&iiextmetadatafilter=Artist%7CLicenseShortName%7CDateTimeOriginal",
    ])?;
    let body: serde_json::Value = serde_json::from_slice(&body).ok()?;
    if body.get("error").is_some() {
        return None;
    }
    let found = match best(&body, registration) {
        // a picture that did not arrive is asked for again next time
        Some((mut p, thumb)) => {
            p.photo = crate::hd::data_url(&curl(&[&thumb])?)?;
            Some(p)
        }
        None => None,
    };
    if let Ok(json) = serde_json::to_vec(&found) {
        let _ = write_atomic(&path, &json);
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(title: &str, by: &str, licence: &str, date: &str) -> serde_json::Value {
        json!({ "title": title, "imageinfo": [{ "thumburl": format!("https://x/{title}"), "descriptionurl": "https://commons/x",
            "extmetadata": { "Artist": { "value": by }, "LicenseShortName": { "value": licence }, "DateTimeOriginal": { "value": date } } }] })
    }

    #[test]
    fn takes_the_newest_photo_that_names_the_plane() {
        let body = json!({ "query": { "pages": {
            "1": page("File:Boeing 767 N644UA old.jpg", "A", "CC BY-SA 3.0", "1995-06-01"),
            "2": page("File:N644UA at SFO.jpg", "<a href=\"//x\">Anna &amp; Co</a>", "CC BY-SA 2.0", "17 August 2023"),
            "3": page("File:Busy apron.jpg", "C", "CC BY 4.0", "2025-01-01"),
            "4": page("File:N644UA nobody.jpg", "", "CC BY 4.0", "2026-01-01"),
        } } });
        let (p, thumb) = best(&body, "N644UA").unwrap();
        assert_eq!((p.by.as_str(), p.licence.as_str()), ("Anna & Co", "CC BY-SA 2.0"));
        assert_eq!(thumb, "https://x/File:N644UA at SFO.jpg");
    }

    #[test]
    fn no_category_is_no_photo() {
        // the answer for a category that does not exist
        assert!(best(&json!({ "batchcomplete": "" }), "N1").is_none());
    }

    #[test]
    fn only_registrations_reach_the_network() {
        assert!(valid("D-ANRI") && valid("N644UA") && valid("18-72427"));
        assert!(!valid("") && !valid("../etc") && !valid("N1|N2") && !valid("d-anri"));
    }
}
