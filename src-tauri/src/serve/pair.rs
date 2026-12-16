//! Who may use this radio: a six-digit code typed once per browser, then a cookie.
//! `serve.json` in the state directory keeps the code and a hash of each cookie, readable by this user only.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Wrong codes taken from anyone within `TRY_WINDOW`; a million codes outlast that rate.
const MAX_TRIES: usize = 10;
const TRY_WINDOW: Duration = Duration::from_secs(600);
/// Paired browsers remembered; the oldest goes first.
const MAX_PAIRED: usize = 50;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Paired {
    pub name: String,
    token: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Door {
    pub code: String,
    /// Tells this radio from others of the same name, and stays when its address changes.
    #[serde(default)]
    pub id: String,
    /// Where the last `squelch serve` listened, so `--status` finds it.
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub paired: Vec<Paired>,
    #[serde(skip)]
    wrong: Vec<Instant>,
}

#[derive(Debug, PartialEq)]
pub enum Refused {
    WrongCode,
    TooMany,
}

fn random<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    getrandom::fill(&mut b).expect("the operating system's random numbers");
    b
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}

fn hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

pub fn new_id() -> String {
    hex(&random::<8>())
}

pub fn new_code() -> String {
    format!("{:06}", u64::from_le_bytes(random()) % 1_000_000)
}

/// Whole or not at all, and only this user may read it.
pub fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().context("no state directory")?;
    std::fs::create_dir_all(dir)?;
    let tmp = path.with_extension("json.new");
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    let mut f = open.open(&tmp).with_context(|| format!("writing {}", tmp.display()))?;
    f.write_all(bytes)?;
    std::fs::rename(&tmp, path).with_context(|| format!("writing {}", path.display()))
}

impl Door {
    pub fn path() -> Option<PathBuf> {
        Some(radio::prefs::state_path()?.with_file_name("serve.json"))
    }

    /// The file as it is, or a new code when there is none. A file that does not parse is an error, not a new code:
    /// replacing it would lock every paired browser out.
    pub fn load(path: &Path) -> Result<Door> {
        match std::fs::read_to_string(path) {
            Ok(t) => serde_json::from_str(&t).with_context(|| format!("reading {}", path.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Door { code: new_code(), ..Default::default() }),
            Err(e) => Err(e).with_context(|| format!("reading {}", path.display())),
        }
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        write_private(path, &serde_json::to_vec_pretty(self)?)
    }

    /// The cookie's value for a browser that typed the right code.
    pub fn pair(&mut self, code: &str, name: &str, now: Instant) -> Result<String, Refused> {
        self.wrong.retain(|t| now.duration_since(*t) < TRY_WINDOW);
        if self.wrong.len() >= MAX_TRIES {
            return Err(Refused::TooMany);
        }
        if code != self.code {
            self.wrong.push(now);
            return Err(Refused::WrongCode);
        }
        let token = hex(&random::<32>());
        self.paired.push(Paired { name: name.into(), token: hash(&token) });
        if self.paired.len() > MAX_PAIRED {
            self.paired.remove(0);
        }
        Ok(token)
    }

    /// Takes the file as someone else left it, and keeps count of the wrong codes.
    pub fn reload(&mut self, file: Door) {
        *self = Door { wrong: std::mem::take(&mut self.wrong), ..file };
    }

    /// The name of the browser holding this cookie.
    pub fn who(&self, token: &str) -> Option<&str> {
        let h = hash(token);
        self.paired.iter().find(|p| p.token == h).map(|p| p.name.as_str())
    }
}

/// "Firefox on Linux", from what the browser says about itself; "Squelch on Globe" for the desktop app (`remote::agent`).
pub fn browser_name(agent: &str) -> String {
    if let Some((_, at)) = agent.strip_prefix("Squelch/").and_then(|a| a.split_once('(')) {
        return format!("Squelch on {}", at.trim_end_matches(')').chars().take(40).collect::<String>());
    }
    // each also names the ones after it, so the order matters
    let browser = [("Edg", "Edge"), ("OPR/", "Opera"), ("Firefox", "Firefox"), ("FxiOS", "Firefox"), ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("Safari", "Safari")];
    let system = [("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Mac OS X", "Mac"), ("Windows", "Windows"), ("CrOS", "Chromebook"), ("Linux", "Linux")];
    let find = |list: &[(&str, &'static str)]| list.iter().find(|(k, _)| agent.contains(k)).map(|(_, n)| *n);
    match (find(&browser), find(&system)) {
        (Some(b), Some(s)) => format!("{b} on {s}"),
        (Some(n), None) | (None, Some(n)) => n.into(),
        (None, None) => "A browser".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_right_code_opens_the_door_and_the_file_never_holds_the_cookie() {
        let mut d = Door { code: "004211".into(), ..Default::default() };
        let token = d.pair("004211", "Firefox on Linux", Instant::now()).unwrap();
        assert_eq!(d.who(&token), Some("Firefox on Linux"));
        assert_eq!(d.who("guess"), None);
        assert!(!serde_json::to_string(&d).unwrap().contains(&token));
    }

    #[test]
    fn guessing_is_slowed_down_even_once_right() {
        let mut d = Door { code: "004211".into(), ..Default::default() };
        let t0 = Instant::now();
        for _ in 0..MAX_TRIES {
            assert_eq!(d.pair("000000", "x", t0), Err(Refused::WrongCode));
        }
        assert_eq!(d.pair("004211", "x", t0), Err(Refused::TooMany));
        assert!(d.pair("004211", "x", t0 + TRY_WINDOW).is_ok());
    }

    #[test]
    fn the_file_comes_back_the_same_and_is_private() {
        let dir = std::env::temp_dir().join(format!("squelch-door-{}", std::process::id()));
        let path = dir.join("serve.json");
        let mut d = Door::load(&path).unwrap();
        assert_eq!(d.code.len(), 6);
        d.pair(&d.code.clone(), "Safari on iPad", Instant::now()).unwrap();
        d.save(&path).unwrap();
        assert_eq!(Door::load(&path).unwrap().paired, d.paired);
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&path).unwrap().permissions()) & 0o777, 0o600);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn names_browsers() {
        assert_eq!(browser_name("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0"), "Firefox on Linux");
        assert_eq!(browser_name("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"), "Safari on Mac");
        assert_eq!(browser_name("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1"), "Safari on iPhone");
        assert_eq!(browser_name("curl/8"), "A browser");
        assert_eq!(browser_name("Squelch/0.2.0 (Globe)"), "Squelch on Globe");
    }
}
