//! Every download goes through here, so all of them treat a missing or dead network the same way: a connection gets
//! `CONNECT_SECS`, and a site that just failed is left alone for `REST`, so what is asked next fails at once.
//! Rules for a source are in `docs/agents/network.md`.
use crate::terrain::USER_AGENT;
use std::collections::HashMap;
use std::fmt;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const CONNECT_SECS: &str = "6";
/// A large download may take minutes, but not this long with nothing coming.
const STALL_SECS: &str = "30";
/// Under the page's own retry of a minute, so that one is never refused for being early.
const REST: Duration = Duration::from_secs(45);
/// Between tries while there is no network. Such a try never reaches the site.
pub const AGAIN: Duration = Duration::from_secs(60);

/// Why there is no answer; its words follow "not looked up:" on a card.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fail {
    /// The site was not reached: no network, a dead link, or a wifi login page in between.
    Away,
    /// Reached, but the answer did not come in time or broke off.
    Cut,
    /// The site answered with an error, or with something else than was asked for.
    Refused,
}

impl fmt::Display for Fail {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self {
            Fail::Away => "no network",
            Fail::Cut => "the network is too slow",
            Fail::Refused => "the site gave no answer",
        })
    }
}
impl std::error::Error for Fail {}

static FAILED: LazyLock<Mutex<HashMap<String, (Instant, Fail)>>> = LazyLock::new(Mutex::default);

/// "https://a.example/b" → "a.example"
fn host(url: &str) -> &str {
    url.split("://").nth(1).unwrap_or(url).split(['/', '?']).next().unwrap_or("")
}

/// What curl's exit code and connect time (0: never connected) say about a failure.
fn fail(code: Option<i32>, connected: Option<f64>) -> Fail {
    match (code, connected) {
        (Some(22), _) => Fail::Refused,
        // no name, no route, or a certificate that is not the site's
        (Some(5 | 6 | 7 | 35 | 60), _) | (_, Some(0.0)) => Fail::Away,
        _ => Fail::Cut,
    }
}

fn curl(args: &[&str], secs: u32) -> Result<Vec<u8>, Fail> {
    let host = host(args.iter().find(|a| a.starts_with("http")).unwrap_or(&"")).to_string();
    let out = Command::new("curl")
        .args(["-sfL", "--compressed", "--connect-timeout", CONNECT_SECS, "--max-time", &secs.to_string(), "--speed-limit", "1", "--speed-time", STALL_SECS, "-A", USER_AGENT, "-w", "%{stderr}%{time_connect}"])
        .args(args)
        .output()
        .map_err(|_| Fail::Refused)?;
    let mut failed = FAILED.lock().unwrap();
    if out.status.success() {
        failed.remove(&host);
        return Ok(out.stdout);
    }
    let why = fail(out.status.code(), String::from_utf8_lossy(&out.stderr).trim().replace(',', ".").parse().ok());
    if why == Fail::Refused {
        failed.remove(&host);
    } else {
        failed.insert(host, (Instant::now(), why));
    }
    Err(why)
}

/// Asks with curl's own arguments, one of them the address. At once `Err` while the site rests.
pub fn ask(args: &[&str], secs: u32) -> Result<Vec<u8>, Fail> {
    if let Some(url) = args.iter().find(|a| a.starts_with("http")) {
        resting(url)?;
    }
    curl(args, secs)
}

pub fn get(url: &str, secs: u32) -> Result<Vec<u8>, Fail> {
    ask(&[url], secs)
}

/// For a button the user pressed: tries even while the site rests.
pub fn insist(url: &str, secs: u32) -> Result<Vec<u8>, Fail> {
    curl(&[url], secs)
}

/// `get` or `insist`, for a source that both the app and a button fetch.
pub type Get = fn(&str, u32) -> Result<Vec<u8>, Fail>;

/// `Err` while the site of this address is left alone.
pub fn resting(url: &str) -> Result<(), Fail> {
    match FAILED.lock().unwrap().get(host(url)) {
        Some((when, why)) if when.elapsed() < REST => Err(*why),
        _ => Ok(()),
    }
}

/// Leaves the site alone: what came was not its answer, as from a wifi login page.
pub fn rest(url: &str) {
    FAILED.lock().unwrap().insert(host(url).to_string(), (Instant::now(), Fail::Away));
}

/// One job in the background at a time, repeated every `AGAIN` until a network is there.
pub struct Behind(AtomicBool);

impl Behind {
    #[allow(clippy::new_without_default)]
    pub const fn new() -> Self {
        Behind(AtomicBool::new(false))
    }

    /// Nothing happens while the last one still runs.
    pub fn run(&'static self, mut job: impl FnMut() -> Result<(), Fail> + Send + 'static) {
        struct Done(&'static AtomicBool);
        impl Drop for Done {
            fn drop(&mut self) {
                self.0.store(false, Ordering::Release);
            }
        }
        if self.0.swap(true, Ordering::AcqRel) {
            return;
        }
        std::thread::spawn(move || {
            let _done = Done(&self.0);
            while job() == Err(Fail::Away) {
                std::thread::sleep(AGAIN);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn a_site_that_is_not_there_is_left_alone_but_a_button_still_tries() {
        // a port nobody listens on, then the same port with a server
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x", l.local_addr().unwrap());
        drop(l);
        assert_eq!(get(&url, 5), Err(Fail::Away));
        assert_eq!(resting(&url), Err(Fail::Away));
        let l = TcpListener::bind(host(&url)).unwrap();
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let _ = s.read(&mut [0; 1024]);
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi").unwrap();
        });
        assert_eq!(get(&url, 5), Err(Fail::Away));
        assert_eq!(insist(&url, 5).unwrap(), b"hi");
        assert_eq!(resting(&url), Ok(()));
        t.join().unwrap();
    }

    #[test]
    fn an_error_answer_is_a_network_and_silence_is_a_slow_one() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x", l.local_addr().unwrap());
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let _ = s.read(&mut [0; 1024]);
            s.write_all(b"HTTP/1.1 404 No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            drop(s);
            let quiet = l.accept().unwrap();
            std::thread::sleep(Duration::from_millis(1500));
            drop(quiet);
        });
        assert_eq!(get(&url, 5), Err(Fail::Refused));
        assert_eq!(resting(&url), Ok(()));
        assert_eq!(get(&url, 1), Err(Fail::Cut));
        assert_eq!(resting(&url), Err(Fail::Cut));
        t.join().unwrap();
    }

    #[test]
    fn reads_the_host_and_the_reason() {
        assert_eq!((host("https://a.example/b?c"), host("https://a.example?b/c")), ("a.example", "a.example"));
        assert_eq!(fail(Some(28), Some(0.0)), Fail::Away);
        assert_eq!(fail(Some(28), Some(0.02)), Fail::Cut);
        assert_eq!(fail(Some(60), Some(0.02)), Fail::Away);
        assert_eq!(fail(None, None), Fail::Cut);
    }
}
