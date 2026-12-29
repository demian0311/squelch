//! AIS messages: the bit layouts of what ships send, read and (for the simulator and tests) written.
//!
//! Layouts after gpsd's AIVDM/AIVDO protocol decoding page: types 1-3 (class A position), 5 (class A static and
//! voyage), 18 (class B position), 19 (class B extended position) and 24 (class B static, parts A and B).
//! Fields are big-endian bit strings; text is six-bit ASCII.

use serde::Serialize;

/// What one message said about one ship; `None` is not sent or "not available".
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Update {
    pub msg_type: u8,
    pub mmsi: u32,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// Knots.
    pub speed: Option<f32>,
    /// Course over ground, degrees true.
    pub course: Option<f32>,
    /// Where the bow points, degrees true.
    pub heading: Option<u16>,
    /// Navigational status, 0-14; 15 (not defined) is `None`.
    pub status: Option<u8>,
    pub name: Option<String>,
    pub callsign: Option<String>,
    /// Ship and cargo type, 1-99.
    pub ship_type: Option<u8>,
    /// Bow to stern and port to starboard, metres.
    pub length_m: Option<u16>,
    pub beam_m: Option<u16>,
    pub destination: Option<String>,
    /// When it says it arrives there: month, day, hour and minute, UTC. No year is sent.
    pub eta: Option<[u8; 4]>,
    /// Metres.
    pub draught: Option<f32>,
    /// Class B: small craft with the cheaper transponder.
    pub class_b: bool,
}

struct Bits<'a> {
    b: &'a [u8],
    n: usize,
}

impl Bits<'_> {
    fn u(&self, start: usize, len: usize) -> Option<u32> {
        if start + len > self.n {
            return None;
        }
        let mut v = 0u32;
        for i in start..start + len {
            v = v << 1 | (self.b[i / 8] >> (7 - i % 8) & 1) as u32;
        }
        Some(v)
    }
    fn i(&self, start: usize, len: usize) -> Option<i32> {
        let v = self.u(start, len)?;
        Some(((v << (32 - len)) as i32) >> (32 - len))
    }
    fn text(&self, start: usize, chars: usize) -> Option<String> {
        let mut s = String::new();
        for k in 0..chars {
            let c = self.u(start + 6 * k, 6)? as u8;
            if c == 0 {
                break;
            }
            s.push(if c < 32 { (c + 64) as char } else { c as char });
        }
        let s = s.trim_end().to_string();
        Some(s)
    }
}

fn some_text(s: Option<String>) -> Option<String> {
    s.filter(|s| !s.is_empty())
}

/// Latitude and longitude in 1/10000 minute; 91° and 181° say "not available".
fn position(b: &Bits, lon_at: usize, lat_at: usize) -> (Option<f64>, Option<f64>) {
    let lon = b.i(lon_at, 28).map(|v| v as f64 / 600_000.0).filter(|v| v.abs() <= 180.0);
    let lat = b.i(lat_at, 27).map(|v| v as f64 / 600_000.0).filter(|v| v.abs() <= 90.0);
    match (lat, lon) {
        (Some(a), Some(o)) if !(a == 0.0 && o == 0.0) => (Some(a), Some(o)),
        _ => (None, None),
    }
}

/// 1023 is "not available"; 1022 is "102.2 knots or more", which no ship does: a moored one sent it on 2026-12-22.
fn speed(v: Option<u32>) -> Option<f32> {
    v.filter(|&v| v < 1022).map(|v| v as f32 / 10.0)
}
fn course(v: Option<u32>) -> Option<f32> {
    v.filter(|&v| v < 3600).map(|v| v as f32 / 10.0)
}
fn heading(v: Option<u32>) -> Option<u16> {
    v.filter(|&v| v < 360).map(|v| v as u16)
}
fn ship_type(v: Option<u32>) -> Option<u8> {
    v.filter(|&v| (1..=99).contains(&v)).map(|v| v as u8)
}
/// Bow, stern, port, starboard to a length and beam; all zero is "not sent".
fn size(b: &Bits, at: usize, u: &mut Update) {
    let (Some(bow), Some(stern), Some(port), Some(stbd)) = (b.u(at, 9), b.u(at + 9, 9), b.u(at + 18, 6), b.u(at + 24, 6)) else { return };
    if bow + stern > 0 {
        u.length_m = Some((bow + stern) as u16);
    }
    if port + stbd > 0 {
        u.beam_m = Some((port + stbd) as u16);
    }
}

/// Month, day, hour and minute; a part that is not sent (0, 0, 24, 60) leaves no time to show.
fn eta(b: &Bits, at: usize) -> Option<[u8; 4]> {
    let [month, day, hour, minute] = [b.u(at, 4)?, b.u(at + 4, 5)?, b.u(at + 9, 5)?, b.u(at + 14, 6)?];
    ((1..=12).contains(&month) && (1..=31).contains(&day) && hour < 24 && minute < 60).then_some([month as u8, day as u8, hour as u8, minute as u8])
}

/// One message's payload, `nbits` long, most significant bit of the first byte first.
pub fn parse(bytes: &[u8], nbits: usize) -> Option<Update> {
    let b = Bits { b: bytes, n: nbits.min(bytes.len() * 8) };
    let msg_type = b.u(0, 6)? as u8;
    let mut u = Update { msg_type, mmsi: b.u(8, 30)?, ..Default::default() };
    if u.mmsi == 0 {
        return None;
    }
    match msg_type {
        1..=3 => {
            if b.n < 137 {
                return None;
            }
            u.status = b.u(38, 4).filter(|&s| s != 15).map(|s| s as u8);
            u.speed = speed(b.u(50, 10));
            (u.lat, u.lon) = position(&b, 61, 89);
            u.course = course(b.u(116, 12));
            u.heading = heading(b.u(128, 9));
        }
        5 => {
            if b.n < 420 {
                return None;
            }
            u.callsign = some_text(b.text(70, 7));
            u.name = some_text(b.text(112, 20));
            u.ship_type = ship_type(b.u(232, 8));
            size(&b, 240, &mut u);
            u.eta = eta(&b, 274);
            u.draught = b.u(294, 8).filter(|&d| d > 0).map(|d| d as f32 / 10.0);
            u.destination = some_text(b.text(302, 20));
        }
        18 | 19 => {
            if b.n < 133 {
                return None;
            }
            u.class_b = true;
            u.speed = speed(b.u(46, 10));
            (u.lat, u.lon) = position(&b, 57, 85);
            u.course = course(b.u(112, 12));
            u.heading = heading(b.u(124, 9));
            if msg_type == 19 && b.n >= 301 {
                u.name = some_text(b.text(143, 20));
                u.ship_type = ship_type(b.u(263, 8));
                size(&b, 271, &mut u);
            }
        }
        24 => {
            u.class_b = true;
            match b.u(38, 2)? {
                0 => u.name = some_text(b.text(40, 20)),
                1 => {
                    u.ship_type = ship_type(b.u(40, 8));
                    u.callsign = some_text(b.text(90, 7));
                    size(&b, 132, &mut u);
                }
                _ => return None,
            }
        }
        _ => return None,
    }
    Some(u)
}

/// A message to send, built field by field.
#[derive(Default)]
pub struct Writer {
    bits: Vec<bool>,
}

impl Writer {
    pub fn u(&mut self, v: u64, len: usize) -> &mut Self {
        for k in (0..len).rev() {
            self.bits.push(v >> k & 1 == 1);
        }
        self
    }
    pub fn i(&mut self, v: i64, len: usize) -> &mut Self {
        self.u(v as u64 & ((1u64 << len) - 1), len)
    }
    pub fn text(&mut self, s: &str, chars: usize) -> &mut Self {
        let mut it = s.bytes().map(|c| c.to_ascii_uppercase());
        for _ in 0..chars {
            let c = it.next().unwrap_or(b'@');
            self.u(if c >= 64 { c as u64 - 64 } else { c as u64 & 63 }, 6);
        }
        self
    }
    /// The payload bytes, padded with zeros to a whole byte, and the bit count.
    pub fn bytes(&self) -> (Vec<u8>, usize) {
        let mut out = vec![0u8; self.bits.len().div_ceil(8)];
        for (i, &b) in self.bits.iter().enumerate() {
            out[i / 8] |= (b as u8) << (7 - i % 8);
        }
        (out, self.bits.len())
    }
}

/// Coordinates in AIS units.
fn ll(lat: f64, lon: f64) -> (i64, i64) {
    ((lat * 600_000.0).round() as i64, (lon * 600_000.0).round() as i64)
}

/// A class A position report (type 1).
pub fn position_a(mmsi: u32, status: u8, speed_kn: f32, lat: f64, lon: f64, course: f32, heading: u16) -> Vec<u8> {
    let (la, lo) = ll(lat, lon);
    let mut w = Writer::default();
    w.u(1, 6).u(0, 2).u(mmsi as u64, 30).u(status as u64, 4).i(-128, 8);
    w.u((speed_kn * 10.0).round() as u64, 10).u(1, 1).i(lo, 28).i(la, 27);
    w.u((course * 10.0).round() as u64, 12).u(heading as u64, 9).u(0, 6).u(0, 2).u(0, 3).u(0, 1).u(0, 19);
    w.bytes().0
}

/// Class A static and voyage data (type 5); `length_m` is split 80 % bow, 20 % stern.
pub fn static_a(mmsi: u32, callsign: &str, name: &str, ship_type: u8, length_m: u16, beam_m: u16, draught: f32, destination: &str) -> Vec<u8> {
    let bow = length_m as u64 * 4 / 5;
    let mut w = Writer::default();
    w.u(5, 6).u(0, 2).u(mmsi as u64, 30).u(0, 2).u(0, 30).text(callsign, 7).text(name, 20).u(ship_type as u64, 8);
    w.u(bow, 9).u(length_m as u64 - bow, 9).u(beam_m as u64 / 2, 6).u(beam_m as u64 - beam_m as u64 / 2, 6).u(1, 4);
    w.u(0, 20).u((draught * 10.0).round() as u64, 8).text(destination, 20).u(0, 1).u(0, 1);
    w.bytes().0
}

/// A class B position report (type 18).
pub fn position_b(mmsi: u32, speed_kn: f32, lat: f64, lon: f64, course: f32, heading: u16) -> Vec<u8> {
    let (la, lo) = ll(lat, lon);
    let mut w = Writer::default();
    w.u(18, 6).u(0, 2).u(mmsi as u64, 30).u(0, 8).u((speed_kn * 10.0).round() as u64, 10).u(0, 1).i(lo, 28).i(la, 27);
    w.u((course * 10.0).round() as u64, 12).u(heading as u64, 9).u(0, 6).u(0, 2).u(1, 1).u(0, 5).u(0, 1).u(0, 20);
    w.bytes().0
}

/// Class B static data, part A (the name) and part B (type, callsign, size).
pub fn static_b(mmsi: u32, name: &str, ship_type: u8, callsign: &str, length_m: u16, beam_m: u16) -> [Vec<u8>; 2] {
    let mut a = Writer::default();
    a.u(24, 6).u(0, 2).u(mmsi as u64, 30).u(0, 2).text(name, 20);
    let mut b = Writer::default();
    b.u(24, 6).u(0, 2).u(mmsi as u64, 30).u(1, 2).u(ship_type as u64, 8).text("", 7).text(callsign, 7);
    b.u(0, 9).u(length_m as u64, 9).u(0, 6).u(beam_m as u64, 6).u(0, 6);
    [a.bytes().0, b.bytes().0]
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// An NMEA AIVDM sentence's payload (or several, for a message in parts), de-armoured.
    pub fn nmea(parts: &[&str]) -> (Vec<u8>, usize) {
        let mut w = Writer::default();
        for s in parts {
            let f: Vec<&str> = s.split(',').collect();
            let fill: usize = f[6][..1].parse().unwrap();
            let mut bits = Vec::new();
            for c in f[5].bytes() {
                let mut v = c - 48;
                if v > 40 {
                    v -= 8;
                }
                for k in (0..6).rev() {
                    bits.push(v >> k & 1 == 1);
                }
            }
            bits.truncate(bits.len() - fill);
            for b in bits {
                w.u(b as u64, 1);
            }
        }
        w.bytes()
    }

    fn read(parts: &[&str]) -> Update {
        let (b, n) = nmea(parts);
        parse(&b, n).expect("parses")
    }

    fn near(a: Option<f64>, b: f64) -> bool {
        a.is_some_and(|a| (a - b).abs() < 2e-6)
    }

    #[test]
    fn a_speed_no_ship_does_is_unknown() {
        assert_eq!(speed(Some(1021)), Some(102.1));
        assert_eq!((speed(Some(1022)), speed(Some(1023))), (None, None));
    }

    #[test]
    fn class_a_positions() {
        let u = read(&["!AIVDM,1,1,,B,15M67FC000G?ufbE`FepT@3n00Sa,0*5C"]);
        assert_eq!((u.msg_type, u.mmsi, u.status, u.speed, u.course, u.heading), (1, 366_053_209, Some(3), Some(0.0), Some(219.3), Some(1)));
        assert!(near(u.lon, -122.341618) && near(u.lat, 37.802118), "{u:?}");
        let u = read(&["!AIVDM,1,1,,A,15NPOOPP00o?b=bE`UNv4?w428D;,0*24"]);
        assert_eq!((u.mmsi, u.status, u.speed, u.course, u.heading), (367_533_950, Some(0), Some(0.0), None, None));
        assert!((u.lat.unwrap() - 37.8084).abs() < 1e-4 && (u.lon.unwrap() + 122.4082).abs() < 1e-4, "{u:?}");
        let u = read(&["!AIVDM,1,1,,A,35NSH95001G?wopE`beasVk@0E5:,0*6F"]);
        assert_eq!((u.msg_type, u.mmsi, u.status, u.speed, u.course, u.heading), (3, 367_581_220, Some(5), Some(0.1), Some(254.2), Some(217)));
        assert!((u.lat.unwrap() - 37.8107).abs() < 1e-4 && (u.lon.unwrap() + 122.3343).abs() < 1e-4, "{u:?}");
        let u = read(&["!AIVDM,1,1,,B,25Cjtd0Oj;Jp7ilG7=UkKBoB0<06,0*60"]);
        assert_eq!((u.msg_type, u.mmsi, u.speed, u.course, u.heading), (2, 356_302_000, Some(13.9), Some(87.7), Some(91)));
        assert!(near(u.lon, -71.626143) && near(u.lat, 40.392358), "{u:?}");
    }

    #[test]
    fn class_a_static_in_two_sentences() {
        let u = read(&["!AIVDM,2,1,1,A,55?MbV02;H;s<HtKR20EHE:0@T4@Dn2222222216L961O5Gf0NSQEp6ClRp8,0*1C", "!AIVDM,2,2,1,A,88888888880,2*25"]);
        assert_eq!(u.mmsi, 351_759_000);
        assert_eq!((u.callsign.as_deref(), u.name.as_deref(), u.ship_type), (Some("3FOF8"), Some("EVER DIADEM"), Some(70)));
        assert_eq!((u.length_m, u.beam_m, u.draught, u.destination.as_deref()), (Some(295), Some(32), Some(12.2), Some("NEW YORK")));
        assert_eq!(u.eta, Some([5, 15, 14, 0]));
    }

    #[test]
    fn class_b() {
        let u = read(&["!AIVDM,1,1,,A,B52K>;h00Fc>jpUlNV@ikwpUoP06,0*4C"]);
        assert_eq!((u.msg_type, u.mmsi, u.speed, u.course, u.heading, u.class_b), (18, 338_087_471, Some(0.1), Some(79.6), None, true));
        assert!(near(u.lon, -74.072132) && near(u.lat, 40.68454), "{u:?}");
        let u = read(&["!AIVDM,1,1,,A,H42O55i18tMET00000000000000,2*6D"]);
        assert_eq!((u.msg_type, u.mmsi, u.name.as_deref()), (24, 271_041_815, Some("PROGUY")));
        let u = read(&["!AIVDM,1,1,,A,H42O55lti4hhhilD3nink000?050,0*40"]);
        assert_eq!((u.mmsi, u.ship_type, u.callsign.as_deref(), u.length_m, u.beam_m), (271_041_815, Some(60), Some("TC6163"), Some(15), Some(5)));
        let u = read(&["!AIVDM,1,1,,B,C5N3SRgPEnJGEBT>NhWAwwo862PaLELTBJ:V00000000S0D:R220,0*0B"]);
        assert_eq!((u.msg_type, u.mmsi, u.speed, u.course, u.heading), (19, 367_059_850, Some(8.7), Some(335.9), None));
        assert!((u.lat.unwrap() - 29.543695).abs() < 1e-5 && (u.lon.unwrap() + 88.8103917).abs() < 1e-5, "{u:?}");
        assert_eq!((u.name.as_deref(), u.ship_type, u.length_m, u.beam_m), (Some("CAPT.J.RIMES"), Some(70), Some(26), Some(8)));
    }

    #[test]
    fn what_the_simulator_writes_reads_back() {
        let p = position_a(366_000_001, 0, 14.2, 20.51, -86.97, 200.5, 201);
        let u = parse(&p, 168).unwrap();
        assert_eq!((u.mmsi, u.status, u.speed, u.course, u.heading), (366_000_001, Some(0), Some(14.2), Some(200.5), Some(201)));
        assert!(near(u.lat, 20.51) && near(u.lon, -86.97));
        let s = static_a(366_000_001, "WXY12", "Coral Tide", 60, 294, 38, 8.3, "Cozumel");
        let u = parse(&s, 424).unwrap();
        assert_eq!((u.name.as_deref(), u.callsign.as_deref(), u.ship_type, u.length_m, u.beam_m, u.draught, u.destination.as_deref()), (Some("CORAL TIDE"), Some("WXY12"), Some(60), Some(294), Some(38), Some(8.3), Some("COZUMEL")));
        assert_eq!(u.eta, None);
        let u = parse(&position_b(366_000_002, 6.0, 20.33, -87.12, 175.0, 511), 168).unwrap();
        assert_eq!((u.msg_type, u.speed, u.heading, u.class_b), (18, Some(6.0), None, true));
        let [a, b] = static_b(366_000_002, "Blue Heron", 36, "WDA1234", 13, 4);
        assert_eq!(parse(&a, 160).unwrap().name.as_deref(), Some("BLUE HERON"));
        let u = parse(&b, 168).unwrap();
        assert_eq!((u.ship_type, u.callsign.as_deref(), u.length_m, u.beam_m), (Some(36), Some("WDA1234"), Some(13), Some(4)));
    }
}
