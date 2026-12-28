//! What an APRS frame says: AX.25 addresses, then a position, an object, weather, a status or a message.
//! After the APRS Protocol Reference 1.0.1. Every byte comes off the air, so nothing here may index past the end.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Weather {
    pub wind_deg: Option<f32>,
    pub wind_mph: Option<f32>,
    pub gust_mph: Option<f32>,
    pub temp_f: Option<f32>,
    /// Rain in the last hour, inches.
    pub rain_in: Option<f32>,
    pub humidity: Option<f32>,
    pub pressure_mb: Option<f32>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Packet {
    /// The callsign that sent it.
    pub from: String,
    /// The object or item it describes, when it is not the sender itself.
    pub object: Option<String>,
    /// The object was taken off the map by its sender.
    pub gone: bool,
    /// The relays that passed it on, in order; empty when it was heard straight from the sender.
    pub via: Vec<String>,
    /// Symbol table and code, two characters.
    pub symbol: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub course: Option<f32>,
    pub speed_kn: Option<f32>,
    pub alt_ft: Option<f32>,
    pub weather: Option<Weather>,
    pub comment: String,
    pub status: Option<String>,
    /// A message to another station: who it is for, and its text.
    pub message: Option<(String, String)>,
}

/// An AX.25 frame without its CRC.
pub fn parse(f: &[u8]) -> Option<Packet> {
    let mut addr = Vec::new();
    let mut at = 0;
    loop {
        let a = f.get(at..at + 7)?;
        addr.push((address(a)?, a[6] & 0x80 != 0));
        at += 7;
        if a[6] & 1 == 1 {
            break;
        }
        if addr.len() == 10 {
            return None;
        }
    }
    // an unnumbered frame with no layer 3, the only kind APRS sends
    if addr.len() < 2 || f.get(at)? & 0xEF != 0x03 || *f.get(at + 1)? != 0xF0 {
        return None;
    }
    let mut p = Packet { from: addr[1].0.clone(), ..Default::default() };
    // a relay sets its bit; WIDE1 and the like are requests, not names
    p.via = addr[2..].iter().filter(|(n, used)| *used && !generic(n)).map(|(n, _)| n.clone()).collect();
    if p.via.is_empty() && addr[2..].iter().any(|(_, used)| *used) {
        p.via.push(String::new());
    }
    let dest = addr[0].0.split('-').next().unwrap_or("").to_string();
    info(&mut p, &dest, &f[at + 2..], true);
    Some(p)
}

fn generic(n: &str) -> bool {
    ["WIDE", "RELAY", "TRACE", "TCPIP"].iter().any(|g| n.starts_with(g))
}

fn address(a: &[u8]) -> Option<String> {
    let mut s = String::new();
    for &c in &a[..6] {
        let c = c >> 1;
        match c {
            b' ' => {}
            b'A'..=b'Z' | b'0'..=b'9' => s.push(c as char),
            _ => return None,
        }
    }
    if s.is_empty() {
        return None;
    }
    let ssid = a[6] >> 1 & 15;
    Some(if ssid > 0 { format!("{s}-{ssid}") } else { s })
}

/// Printable text, with what a radio pads it with taken off.
fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string()
}

fn info(p: &mut Packet, dest: &str, b: &[u8], outer: bool) {
    let Some((&kind, rest)) = b.split_first() else { return };
    match kind {
        b'!' | b'=' => position(p, rest),
        b'/' | b'@' => position(p, rest.get(7..).unwrap_or(&[])),
        b';' => {
            let (Some(name), Some(live)) = (rest.get(..9), rest.get(9)) else { return };
            p.object = Some(text(name)).filter(|n| !n.is_empty());
            p.gone = *live == b'_';
            position(p, rest.get(17..).unwrap_or(&[]));
        }
        b')' => {
            let Some(end) = rest.iter().take(10).position(|&c| c == b'!' || c == b'_') else { return };
            p.object = Some(text(&rest[..end])).filter(|n| !n.is_empty());
            p.gone = rest[end] == b'_';
            position(p, &rest[end + 1..]);
        }
        b'`' | b'\'' => mic_e(p, dest.as_bytes(), rest),
        b'>' => p.status = Some(text(rest)).filter(|s| !s.is_empty()),
        b'_' => p.weather = weather(rest.get(8..).unwrap_or(&[]), Weather::default()).0,
        b':' => {
            if let (Some(to), Some(b':')) = (rest.get(..9), rest.get(9)) {
                let t = text(&rest[10..]);
                let t = t.split('{').next().unwrap_or("").to_string();
                p.message = Some((text(to), t));
            }
        }
        // a packet passed on from another network: SOURCE>DEST,PATH:info
        b'}' if outer => {
            let Some(colon) = rest.iter().position(|&c| c == b':') else { return };
            let head = text(&rest[..colon]);
            let Some((from, to)) = head.split_once('>') else { return };
            if from.is_empty() || from.len() > 9 {
                return;
            }
            p.via = vec![std::mem::replace(&mut p.from, from.to_string())];
            let dest = to.split([',', '-']).next().unwrap_or("").to_string();
            info(p, &dest, &rest[colon + 1..], false);
        }
        _ => {}
    }
}

fn number(b: Option<&[u8]>) -> Option<f32> {
    std::str::from_utf8(b?).ok()?.trim().parse().ok()
}

/// Degrees out of `whole` degree digits and MM.hh. A space hides a digit; the middle of what is left is used.
fn degrees(b: &[u8], whole: usize) -> Option<f64> {
    let mut hidden = false;
    let mut d = [0f64; 7];
    let mut n = 0;
    for (i, &c) in b.iter().enumerate() {
        if i == whole + 2 {
            if c != b'.' {
                return None;
            }
            continue;
        }
        *d.get_mut(n)? = match c {
            b'0'..=b'9' => (c - b'0') as f64,
            b' ' if i >= whole => {
                let first = !std::mem::replace(&mut hidden, true);
                match (first, i == whole) {
                    (true, true) => 3.0,
                    (true, false) => 5.0,
                    _ => 0.0,
                }
            }
            _ => return None,
        };
        n += 1;
    }
    let deg = d[..whole].iter().fold(0.0, |v, x| v * 10.0 + x);
    let m = &d[whole..];
    Some(deg + (m[0] * 10.0 + m[1] + m[2] / 10.0 + m[3] / 100.0) / 60.0)
}

fn place(p: &mut Packet, lat: f64, lon: f64) {
    // 0, 0 is a tracker with no fix
    if lat.abs() <= 90.0 && lon.abs() <= 180.0 && (lat.abs() > 0.01 || lon.abs() > 0.01) {
        (p.lat, p.lon) = (Some(lat), Some(lon));
    }
}

fn position(p: &mut Packet, b: &[u8]) {
    let Some(&first) = b.first() else { return };
    let rest;
    let mut wind = Weather::default();
    if first.is_ascii_digit() || first == b' ' {
        let Some(h) = b.get(..19) else { return };
        let (Some(lat), Some(lon)) = (degrees(&h[..7], 2), degrees(&h[9..17], 3)) else { return };
        let lat = match h[7] { b'N' | b'n' => lat, b'S' | b's' => -lat, _ => return };
        let lon = match h[17] { b'E' | b'e' => lon, b'W' | b'w' => -lon, _ => return };
        place(p, lat, lon);
        p.symbol = symbol(h[8], h[18]);
        let mut after = &b[19..];
        if after.get(3) == Some(&b'/') && after.len() >= 7 {
            let (dir, speed) = (number(after.get(..3)), number(after.get(4..7)));
            if h[18] == b'_' {
                (wind.wind_deg, wind.wind_mph) = (dir, speed);
                after = &after[7..];
            } else if let (Some(d), Some(s)) = (dir, speed) {
                p.course = Some(d % 360.0).filter(|_| d > 0.0);
                p.speed_kn = Some(s);
                after = &after[7..];
            }
        } else if after.starts_with(b"PHG") && after.len() >= 7 {
            after = &after[7..];
        }
        rest = after;
    } else {
        let Some(h) = b.get(..13) else { return };
        let base91 = |b: &[u8]| b.iter().try_fold(0f64, |v, &c| (b'!'..=b'{').contains(&c).then(|| v * 91.0 + (c - b'!') as f64));
        let (Some(y), Some(x)) = (base91(&h[1..5]), base91(&h[5..9])) else { return };
        place(p, 90.0 - y / 380_926.0, -180.0 + x / 190_463.0);
        // a digit laid over the symbol is sent as a letter here
        let over = if (b'a'..=b'j').contains(&h[0]) { h[0] - b'a' + b'0' } else { h[0] };
        p.symbol = symbol(over, h[9]);
        let (c, s, t) = (h[10], h[11], h[12]);
        if (b'!'..=b'z').contains(&c) && (b'!'..=b'{').contains(&s) {
            if t.wrapping_sub(b'!') & 0x18 == 0x10 {
                p.alt_ft = Some(1.002f32.powf((c - b'!') as f32 * 91.0 + (s - b'!') as f32));
            } else {
                let (d, v) = ((c - b'!') as f32 * 4.0, 1.08f32.powi((s - b'!') as i32) - 1.0);
                if h[9] == b'_' {
                    (wind.wind_deg, wind.wind_mph) = (Some(d), Some(v * 1.15078));
                } else {
                    (p.course, p.speed_kn) = (Some(d), Some(v));
                }
            }
        }
        rest = &b[13..];
    }
    let mut rest = rest;
    if p.symbol.as_deref().is_some_and(|s| s.ends_with('_')) {
        (p.weather, rest) = weather(rest, wind);
    }
    comment(p, rest);
}

fn symbol(table: u8, code: u8) -> Option<String> {
    let ok = matches!(table, b'/' | b'\\' | b'0'..=b'9' | b'A'..=b'Z') && (b'!'..=b'~').contains(&code);
    ok.then(|| format!("{}{}", table as char, code as char))
}

/// The comment, with the altitude taken out of it.
fn comment(p: &mut Packet, b: &[u8]) {
    let mut c = text(b);
    if let Some(i) = c.find("/A=") {
        if let Some(ft) = c.get(i + 3..i + 9).and_then(|a| a.parse::<f32>().ok()) {
            p.alt_ft = Some(ft);
            c.replace_range(i..i + 9, "");
        }
    }
    p.comment = c.trim_matches(|c: char| c == '/' || c.is_whitespace()).to_string();
}

/// The lettered weather fields, and what follows them.
fn weather(mut b: &[u8], mut w: Weather) -> (Option<Weather>, &[u8]) {
    while let Some(&k) = b.first() {
        let n = match k {
            b'c' | b's' | b'g' | b't' | b'r' | b'p' | b'P' | b'l' | b'L' => 3,
            b'h' => 2,
            b'b' => 5,
            _ => break,
        };
        let Some(field) = b.get(1..1 + n) else { break };
        // dots or spaces: the station has no such sensor
        if !field.iter().all(|c| c.is_ascii_digit() || matches!(c, b'.' | b' ' | b'-')) {
            break;
        }
        let v = number(Some(field));
        match k {
            b'c' => w.wind_deg = v,
            b's' if w.wind_mph.is_none() => w.wind_mph = v,
            b'g' => w.gust_mph = v,
            b't' => w.temp_f = v,
            b'r' => w.rain_in = v.map(|v| v / 100.0),
            b'h' => w.humidity = v.map(|v| if v == 0.0 { 100.0 } else { v }),
            b'b' => w.pressure_mb = v.map(|v| v / 10.0),
            _ => {}
        }
        b = &b[1 + n..];
    }
    ((w != Weather::default()).then_some(w), b)
}

/// Mic-E: the latitude is in the destination address, the rest in the first bytes.
fn mic_e(p: &mut Packet, dest: &[u8], b: &[u8]) {
    let (Some(d), Some(h)) = (dest.get(..6), b.get(..8)) else { return };
    let mut lat = [0u8; 7];
    for (i, &c) in d.iter().enumerate() {
        lat[if i < 4 { i } else { i + 1 }] = match c {
            b'0'..=b'9' => c,
            b'A'..=b'J' => c - b'A' + b'0',
            b'P'..=b'Y' => c - b'P' + b'0',
            b'K' | b'L' | b'Z' => b' ',
            _ => return,
        };
    }
    lat[4] = b'.';
    let high = |i: usize| (b'P'..=b'Z').contains(&d[i]);
    let Some(lat) = degrees(&lat, 2) else { return };
    if h[..6].iter().any(|&c| c < 28) {
        return;
    }
    let v = |i: usize| (h[i] - 28) as f64;
    let mut deg = v(0) + if high(4) { 100.0 } else { 0.0 };
    if (180.0..190.0).contains(&deg) {
        deg -= 80.0;
    } else if (190.0..200.0).contains(&deg) {
        deg -= 190.0;
    }
    let min = if v(1) >= 60.0 { v(1) - 60.0 } else { v(1) };
    let lon = deg + (min + v(2) / 100.0) / 60.0;
    place(p, if high(3) { lat } else { -lat }, if high(5) { -lon } else { lon });
    let (sp, dc, se) = (h[3] as u32 - 28, h[4] as u32 - 28, h[5] as u32 - 28);
    let speed = sp * 10 + dc / 10;
    let course = dc % 10 * 100 + se;
    p.speed_kn = Some(if speed >= 800 { speed - 800 } else { speed } as f32);
    p.course = Some(if course >= 400 { course - 400 } else { course } as f32).filter(|&c| c > 0.0 && c <= 360.0).map(|c| c % 360.0);
    p.symbol = symbol(h[7], h[6]);
    let mut rest = &b[8..];
    // which radio it is: one character first, for some two last
    if let Some((&k, r)) = rest.split_first().filter(|(k, _)| matches!(k, b' ' | b'>' | b']' | b'`' | b'\'')) {
        rest = r;
        if matches!(k, b'`' | b'\'') && rest.len() >= 2 {
            rest = &rest[..rest.len() - 2];
        }
    }
    if rest.get(3) == Some(&b'}') && rest[..3].iter().all(|c| (b'!'..=b'{').contains(c)) {
        let m = rest[..3].iter().fold(0f32, |v, &c| v * 91.0 + (c - b'!') as f32) - 10_000.0;
        p.alt_ft = Some(m * 3.28084);
        rest = &rest[4..];
    }
    comment(p, rest);
}

/// A frame as sent, for tests and the simulator. A relay ending in `*` has passed it on.
pub fn frame(from: &str, dest: &str, via: &[&str], info: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut addr = |s: &str, bits: u8, last: bool| {
        let (used, s) = (s.ends_with('*'), s.trim_end_matches('*'));
        let (call, ssid) = s.split_once('-').unwrap_or((s, "0"));
        out.extend(format!("{call:<6}").bytes().take(6).map(|c| c << 1));
        out.push(bits | (used as u8) << 7 | 0x60 | ssid.parse::<u8>().unwrap_or(0) << 1 | last as u8);
    };
    addr(dest, 0x80, false);
    addr(from, 0, via.is_empty());
    for (i, v) in via.iter().enumerate() {
        addr(v, 0, i + 1 == via.len());
    }
    out.extend([0x03, 0xF0]);
    out.extend(info);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(info: &[u8]) -> Packet {
        parse(&frame("N0CALL-9", "APRS", &[], info)).unwrap()
    }
    fn near(a: Option<f64>, b: f64) {
        assert!((a.unwrap() - b).abs() < 1e-3, "{a:?} {b}");
    }

    #[test]
    fn plain_position_with_course_and_altitude() {
        let p = read(b"/092345z4903.50N/07201.75W>088/036/A=001234 on my way");
        near(p.lat, 49.0583);
        near(p.lon, -72.0292);
        assert_eq!((p.course, p.speed_kn, p.alt_ft), (Some(88.0), Some(36.0), Some(1234.0)));
        assert_eq!((p.symbol.as_deref(), p.comment.as_str()), (Some("/>"), "on my way"));
    }

    #[test]
    fn hidden_digits_give_the_middle() {
        near(read(b"!4903.  N/07201.  W-").lat, 49.0583);
        near(read(b"!49  .  N/072  .  W-").lat, 49.5);
    }

    #[test]
    fn compressed_position() {
        let p = read(b"=/5L!!<*e7>7P[");
        near(p.lat, 49.5);
        near(p.lon, -72.75);
        assert_eq!(p.course, Some(88.0));
        assert!((p.speed_kn.unwrap() - 36.2).abs() < 0.1);
    }

    #[test]
    fn mic_e_position() {
        let p = parse(&frame("N0CALL-7", "S32U6T", &[], b"`(_fn\"Oj/")).unwrap();
        near(p.lat, 33.4273);
        near(p.lon, -12.129);
        assert_eq!((p.speed_kn, p.course, p.symbol.as_deref()), (Some(20.0), Some(251.0), Some("/j")));
    }

    /// Checked against aprslib 2026-12-27: 100 degrees more, and an altitude of 61 m.
    #[test]
    fn mic_e_past_100_degrees_and_with_altitude() {
        let p = parse(&frame("N0CALL-7", "S32UVT", &[], b"`(_fn\"Oj/]\"4T}hello")).unwrap();
        near(p.lon, -112.129);
        assert_eq!((p.alt_ft.map(|a| a.round()), p.comment.as_str()), (Some(200.0), "hello"));
    }

    #[test]
    fn weather_station() {
        let p = read(b"!4903.50N/07201.75W_220/004g005t077r001p002P003h50b09900wDvs");
        let w = p.weather.unwrap();
        assert_eq!((w.wind_deg, w.wind_mph, w.gust_mph, w.temp_f), (Some(220.0), Some(4.0), Some(5.0), Some(77.0)));
        assert_eq!((w.humidity, w.pressure_mb, w.rain_in), (Some(50.0), Some(990.0), Some(0.01)));
        assert_eq!(p.comment, "wDvs");
        let w = read(b"_10090556c220s004g005t-07r...p...P...h00b.....").weather.unwrap();
        assert_eq!((w.temp_f, w.humidity, w.pressure_mb, w.wind_mph), (Some(-7.0), Some(100.0), None, Some(4.0)));
    }

    #[test]
    fn objects_messages_status_and_relays() {
        let p = read(b";LEADER   *092345z4903.50N/07201.75W>088/036");
        assert_eq!((p.object.as_deref(), p.gone, p.lat.is_some()), (Some("LEADER"), false, true));
        assert!(read(b")AID #2_4903.50N/07201.75WA").gone);
        assert_eq!(read(b":N0CALL-1 :hello{003").message, Some(("N0CALL-1".into(), "hello".into())));
        assert_eq!(read(b">Net at 7").status.as_deref(), Some("Net at 7"));
        let p = parse(&frame("N0CALL", "APRS", &["N0RLY*", "WIDE1*", "WIDE2-1"], b">x")).unwrap();
        assert_eq!(p.via, ["N0RLY"]);
        let p = read(b"}N0FAR-5>APRS,TCPIP,N0CALL-9*:!4903.50N/07201.75W>");
        assert_eq!((p.from.as_str(), p.via), ("N0FAR-5", vec!["N0CALL-9".to_string()]));
        near(p.lat, 49.0583);
    }

    #[test]
    fn a_cut_or_damaged_frame_never_panics() {
        let all: [&[u8]; 8] = [
            b"/092345z4903.50N/07201.75W>088/036/A=001234 on",
            b"=/5L!!<*e7>7P[",
            b"!4903.50N/07201.75W_220/004g005t077r001p002P003h50b09900",
            b";LEADER   *092345z4903.50N/07201.75W>",
            b")AID!4903.50N/07201.75WA",
            b"`(_fn\"Oj/]\"4T}hello",
            b":N0CALL-1 :hello{003",
            b"}N0FAR>APRS,TCPIP*:!4903.50N/07201.75W>/A=\xc3\xa9\xc3\xa91234",
        ];
        for i in all {
            let f = frame("N0CALL-9", "S32U6T", &["N0RLY*"], i);
            for n in 0..=f.len() {
                let _ = parse(&f[..n]);
            }
            for k in 0..f.len() {
                for v in [0, 1, b' ', b'_', b'}', 0x80, 0xC3, 0xFF] {
                    let mut g = f.clone();
                    g[k] = v;
                    let _ = parse(&g);
                }
            }
        }
    }
}
