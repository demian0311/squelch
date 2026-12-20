//! AIS messages as NMEA 0183 `!AIVDM` sentences, the text line chart apps and AIS networks read, and back.
//!
//! Each line written starts with an NMEA 4.0 tag block: `\c:<unix seconds>,t:<power dB full scale>*hh\`. `c` is the
//! standard time field; `t` (text) carries the power the message arrived at, so a replay can guess the own ship again.

/// Payload characters in one sentence; a longer message goes in parts (82-character sentence limit).
const PART_CHARS: usize = 60;

fn checksum(s: &str) -> u8 {
    s.bytes().fold(0, |a, b| a ^ b)
}

/// The sentences for one message of `nbits` bits, MSB first in `bytes`; `seq` (0-9) ties the parts of a long message.
pub fn sentences(bytes: &[u8], nbits: usize, channel: char, seq: u8) -> Vec<String> {
    let nbits = nbits.min(bytes.len() * 8);
    let bit = |i: usize| (bytes[i / 8] >> (7 - i % 8)) & 1;
    let chars: Vec<u8> = (0..nbits.div_ceil(6))
        .map(|c| {
            let v = (0..6).fold(0u8, |v, k| v << 1 | if c * 6 + k < nbits { bit(c * 6 + k) } else { 0 });
            if v < 40 { v + 48 } else { v + 56 }
        })
        .collect();
    let fill = (6 - nbits % 6) % 6;
    let parts: Vec<&[u8]> = chars.chunks(PART_CHARS).collect();
    let n = parts.len().max(1);
    let seq = if n > 1 { (seq % 10).to_string() } else { String::new() };
    (0..n)
        .map(|i| {
            let payload = parts.get(i).map(|p| std::str::from_utf8(p).unwrap()).unwrap_or("");
            let body = format!("AIVDM,{n},{},{seq},{channel},{payload},{}", i + 1, if i + 1 == n { fill } else { 0 });
            format!("!{body}*{:02X}", checksum(&body))
        })
        .collect()
}

/// `sentence` behind a tag block holding its time and power.
pub fn tagged(t_ms: u64, power_db: f32, sentence: &str) -> String {
    let tag = format!("c:{},t:{power_db:.1}", t_ms / 1000);
    format!("\\{tag}*{:02X}\\{sentence}", checksum(&tag))
}

/// One message read back: its bytes and bit count, channel, and the time and power its tag block gave.
#[derive(Clone, Debug, PartialEq)]
pub struct Heard {
    pub bytes: Vec<u8>,
    pub nbits: usize,
    pub channel: char,
    pub t_ms: Option<u64>,
    pub power_db: Option<f32>,
}

/// Reads lines and joins the parts of long messages. Lines with a bad checksum or not `!AIVDM`/`!AIVDO` are skipped.
#[derive(Default)]
pub struct Reader {
    /// Parts so far of a long message: its seq and channel, count, and the payload and tag of each part.
    parts: Vec<(String, char, usize, Vec<String>, Option<u64>, Option<f32>)>,
}

impl Reader {
    pub fn line(&mut self, line: &str) -> Option<Heard> {
        let mut rest = line.trim();
        let (mut t_ms, mut power_db) = (None, None);
        if let Some(r) = rest.strip_prefix('\\') {
            let (tag, after) = r.split_once('\\')?;
            for f in tag.split('*').next()?.split(',') {
                match f.split_once(':') {
                    Some(("c", v)) => t_ms = v.parse::<u64>().ok().map(|s| if s > 100_000_000_000 { s } else { s * 1000 }),
                    Some(("t", v)) => power_db = v.parse().ok(),
                    _ => {}
                }
            }
            rest = after;
        }
        let (body, sum) = rest.strip_prefix('!')?.split_once('*')?;
        if u8::from_str_radix(sum.get(..2)?, 16).ok()? != checksum(body) {
            return None;
        }
        let f: Vec<&str> = body.split(',').collect();
        if f.len() < 7 || !(f[0].ends_with("VDM") || f[0].ends_with("VDO")) {
            return None;
        }
        let (n, i): (usize, usize) = (f[1].parse().ok()?, f[2].parse().ok()?);
        let channel = f[4].chars().next().unwrap_or('A');
        let fill: usize = f[6].parse().ok()?;
        let payload = if n == 1 {
            f[5].to_string()
        } else {
            let seq = f[3].to_string();
            if i == 1 {
                self.parts.retain(|p| !(p.0 == seq && p.1 == channel));
                self.parts.push((seq, channel, n, vec![f[5].to_string()], t_ms, power_db));
                return None;
            }
            let k = self.parts.iter().position(|p| p.0 == seq && p.1 == channel && p.2 == n && p.3.len() + 1 == i)?;
            self.parts[k].3.push(f[5].to_string());
            if i < n {
                return None;
            }
            let p = self.parts.remove(k);
            (t_ms, power_db) = (p.4.or(t_ms), p.5.or(power_db));
            p.3.concat()
        };
        let mut bits = Vec::with_capacity(payload.len() * 6);
        for c in payload.bytes() {
            let v = c.checked_sub(48)?;
            let v = if v > 40 { v - 8 } else { v };
            bits.extend((0..6).rev().map(|k| v >> k & 1 == 1));
        }
        bits.truncate(bits.len().checked_sub(fill)?);
        let mut bytes = vec![0u8; bits.len().div_ceil(8)];
        for (j, b) in bits.iter().enumerate() {
            bytes[j / 8] |= (*b as u8) << (7 - j % 8);
        }
        Some(Heard { nbits: bits.len(), bytes, channel, t_ms, power_db })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ais::msg;

    /// Published sentences, the same ones `msg`'s tests decode.
    const ONES: [&str; 8] = [
        "!AIVDM,1,1,,B,15M67FC000G?ufbE`FepT@3n00Sa,0*5C",
        "!AIVDM,1,1,,A,15NPOOPP00o?b=bE`UNv4?w428D;,0*24",
        "!AIVDM,1,1,,A,35NSH95001G?wopE`beasVk@0E5:,0*6F",
        "!AIVDM,1,1,,B,25Cjtd0Oj;Jp7ilG7=UkKBoB0<06,0*60",
        "!AIVDM,1,1,,A,B52K>;h00Fc>jpUlNV@ikwpUoP06,0*4C",
        "!AIVDM,1,1,,A,H42O55i18tMET00000000000000,2*6D",
        "!AIVDM,1,1,,A,H42O55lti4hhhilD3nink000?050,0*40",
        "!AIVDM,1,1,,B,C5N3SRgPEnJGEBT>NhWAwwo862PaLELTBJ:V00000000S0D:R220,0*0B",
    ];
    const FIVE: [&str; 2] = ["!AIVDM,2,1,1,A,55?MbV02;H;s<HtKR20EHE:0@T4@Dn2222222216L961O5Gf0NSQEp6ClRp8,0*1C", "!AIVDM,2,2,1,A,88888888880,2*25"];
    const ONE: &str = ONES[0];

    #[test]
    fn published_sentences_read_back_and_write_the_same() {
        for line in ONES {
            let h = Reader::default().line(line).unwrap();
            assert_eq!((h.bytes.clone(), h.nbits), msg::tests::nmea(&[line]), "{line}");
            assert_eq!(sentences(&h.bytes, h.nbits, h.channel, 0), vec![line.to_string()]);
        }
    }

    #[test]
    fn a_long_message_goes_in_two_parts_and_comes_back_whole() {
        let mut r = Reader::default();
        assert!(r.line(FIVE[0]).is_none());
        let h = r.line(FIVE[1]).unwrap();
        assert_eq!(h.nbits, 424);
        assert_eq!(msg::parse(&h.bytes, h.nbits).unwrap().mmsi, 351_759_000);
        assert_eq!(sentences(&h.bytes, h.nbits, 'A', 1), FIVE.to_vec());
    }

    #[test]
    fn the_tag_block_keeps_time_and_power() {
        let h = Reader::default().line(&tagged(1_766_000_000_500, -23.4, ONE)).unwrap();
        assert_eq!((h.t_ms, h.power_db), (Some(1_766_000_000_000), Some(-23.4)));
    }

    #[test]
    fn a_bad_checksum_is_skipped() {
        assert!(Reader::default().line(&ONE.replace("*5C", "*5D")).is_none());
    }
}
