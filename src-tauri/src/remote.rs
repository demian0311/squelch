//! The desktop window as a listener on another computer's radio (`squelch serve` there).
//! The page cannot reach the other computer itself (its CSP, cookies and `Origin` all belong to the window), so it
//! hands each request to `radio_ask`, which adds what the radio expects from its own page.
//! `radios.json` in the state directory keeps the radios this computer may use, readable by this user only.

use crate::serve::{self, http::Conn};
use crate::speaker::Speaker;
use anyhow::{bail, Context, Result};
use base64::Engine as _;
use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::BufReader;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;

/// A radio that does not answer its greeting in this time is shown as away.
const GREET: Duration = Duration::from_secs(2);
/// The radio holds a pull for half a second; a map's shading or a recording takes longer.
const ANSWER: Duration = Duration::from_secs(8);
/// The radio closes a connection after 30 s of silence; one this old is not used again.
const FRESH: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Known {
    id: String,
    name: String,
    addr: String,
    /// `name=value`, as the radio set it.
    cookie: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Book {
    /// The radio in use; none is this computer's own.
    current: Option<String>,
    #[serde(default)]
    known: Vec<Known>,
}

impl Book {
    fn path() -> Option<PathBuf> {
        Some(radio::prefs::state_path()?.with_file_name("radios.json"))
    }
    fn load(path: &Path) -> Book {
        std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }
    fn get(&self, id: &str) -> Option<&Known> {
        self.known.iter().find(|k| k.id == id)
    }
    fn put(&mut self, k: Known) {
        self.known.retain(|o| o.id != k.id);
        self.known.push(k);
    }
}

/// What a radio says to anyone who asks (`/hello`).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
struct Hello {
    id: String,
    name: String,
    api: u32,
    /// What it can be asked for (`calls::names`); a radio from before 2026-12-30 does not say.
    calls: Vec<String>,
    paired: bool,
    device: Option<String>,
    on: bool,
    listening: usize,
}

/// One line of the list the page shows.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Row {
    id: String,
    name: String,
    addr: String,
    /// On this computer's list, so it can be forgotten.
    known: bool,
    paired: bool,
    answers: bool,
    device: Option<String>,
    on: bool,
    listening: usize,
    /// The page here and the radio there speak the same language.
    fits: bool,
    /// It lacks something this app asks for, so some screens stay empty.
    older: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Now {
    /// What this page speaks (`serve::API`).
    api: u32,
    id: String,
    name: String,
    addr: String,
}

#[derive(Serialize)]
pub struct Found {
    /// This computer's own dongle, if one is plugged in.
    here: Option<String>,
    current: Option<String>,
    rows: Vec<Row>,
}

#[derive(Serialize)]
pub struct Answer {
    status: u16,
    /// Base64, for the reason `feed` gives.
    body: String,
}

#[derive(Default)]
pub struct Radios {
    book: Mutex<Option<Book>>,
    idle: Mutex<Vec<(String, Instant, Conn)>>,
    /// Addresses that radios on this network announced, by the name of the announcement.
    heard: Arc<Mutex<HashMap<String, Vec<String>>>>,
    looking: Mutex<Option<ServiceDaemon>>,
}

pub fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// "anchor", "anchor:7355" or a pasted "http://anchor:7355/" as `host:port`.
fn address(typed: &str) -> Result<String> {
    let t = typed.trim();
    let t = t.strip_prefix("http://").unwrap_or(t).trim_end_matches('/');
    // it goes into a request's head, so nothing but a host and a port
    if t.is_empty() || !t.chars().all(|c| c.is_ascii_alphanumeric() || ".-_:[]".contains(c)) {
        bail!("That is not an address. Type a computer's name or number, such as anchor:{}.", serve::PORT);
    }
    let has_port = t.rsplit_once(':').is_some_and(|(host, p)| p.parse::<u16>().is_ok() && (!host.contains(':') || host.ends_with(']')));
    let bare_v6 = t.matches(':').count() > 1 && !t.starts_with('[');
    Ok(if bare_v6 {
        format!("[{t}]:{}", serve::PORT)
    } else if has_port {
        t.to_string()
    } else {
        format!("{t}:{}", serve::PORT)
    })
}

fn agent() -> String {
    format!("Squelch/{} ({})", env!("CARGO_PKG_VERSION"), serve::computer_name().chars().filter(|c| c.is_ascii_alphanumeric() || "-_ ".contains(*c)).collect::<String>())
}

impl Radios {
    fn with<T>(&self, f: impl FnOnce(&mut Book) -> T) -> Result<T> {
        let mut slot = locked(&self.book);
        let path = Book::path().context("no folder to keep the list of radios in")?;
        let book = slot.get_or_insert_with(|| Book::load(&path));
        let before = book.clone();
        let out = f(book);
        if *book != before {
            serve::write_private(&path, &serde_json::to_vec_pretty(book)?)?;
        }
        Ok(out)
    }

    fn head(addr: &str, cookie: &str, method: &str, path: &str, length: usize) -> String {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\nUser-Agent: {}\r\nx-squelch: 1\r\nContent-Type: application/json\r\n{}Content-Length: {length}\r\n\r\n",
            agent(),
            if cookie.is_empty() { String::new() } else { format!("Cookie: {cookie}\r\n") },
        )
    }

    /// A radio's sound for `viewer`, as it comes. Nothing for `wait` is an error.
    pub fn sound(&self, id: &str, viewer: &str, form: &str, wait: Duration) -> Result<BufReader<TcpStream>> {
        let k = self.with(|b| b.get(id).cloned())?.context("This computer does not know that radio.")?;
        let head = Self::head(&k.addr, &k.cookie, "POST", &format!("/sound?v={viewer}&as={form}"), 0);
        let (status, from) = Conn::open(&k.addr, GREET)?.stream(head.as_bytes(), wait)?;
        if status != 200 {
            bail!("{} gives no sound: {status}", k.addr);
        }
        Ok(from)
    }

    /// One request, on a connection kept from an earlier one when there is one.
    fn ask(&self, addr: &str, cookie: &str, method: &str, path: &str, body: &[u8], wait: Duration) -> Result<serve::http::Reply> {
        let head = Self::head(addr, cookie, method, path, body.len());
        let kept = {
            let mut idle = locked(&self.idle);
            idle.retain(|(_, at, _)| at.elapsed() < FRESH);
            idle.iter().position(|(a, _, _)| a == addr).map(|i| idle.swap_remove(i).2)
        };
        let mut conn = match kept {
            Some(c) => c,
            None => Conn::open(addr, GREET)?,
        };
        let reply = conn.ask(head.as_bytes(), body, wait)?;
        if !reply.closes {
            locked(&self.idle).push((addr.to_string(), Instant::now(), conn));
        }
        Ok(reply)
    }

    fn hello(&self, addr: &str, cookie: &str) -> Result<Hello> {
        let r = self.ask(addr, cookie, "GET", "/hello", &[], GREET)?;
        if r.status != 200 {
            bail!("{addr} is not a Squelch radio.");
        }
        let h: Hello = serde_json::from_slice(&r.body).ok().with_context(|| format!("{addr} is not a Squelch radio."))?;
        if h.name.is_empty() {
            bail!("{addr} is not a Squelch radio.");
        }
        Ok(h)
    }

    /// Listens for radios announcing themselves on this network, from the first time somebody looks.
    fn look(&self) {
        let mut looking = locked(&self.looking);
        if looking.is_some() {
            return;
        }
        let started = || -> Result<ServiceDaemon> {
            let d = ServiceDaemon::new()?;
            let _ = d.disable_interface(IfKind::IPv6);
            let events = d.browse(serve::SERVICE)?;
            let heard = self.heard.clone();
            std::thread::spawn(move || {
                while let Ok(e) = events.recv() {
                    match e {
                        ServiceEvent::ServiceResolved(s) => {
                            let at = s.get_addresses_v4().into_iter().map(|a| format!("{a}:{}", s.get_port())).collect();
                            locked(&heard).insert(s.get_fullname().to_string(), at);
                        }
                        ServiceEvent::ServiceRemoved(_, name) => {
                            locked(&heard).remove(&name);
                        }
                        _ => {}
                    }
                }
            });
            Ok(d)
        };
        match started() {
            Ok(d) => *looking = Some(d),
            Err(e) => eprintln!("looking for radios on this network: {e:#}"),
        }
    }

    /// Every radio this computer knows or hears, greeted at once. A known one found at a new address is followed there.
    fn rows(&self) -> Result<Vec<Row>> {
        self.look();
        let known = self.with(|b| b.known.clone())?;
        let heard: Vec<Vec<String>> = locked(&self.heard).values().cloned().collect();
        let (known_said, heard_said) = std::thread::scope(|s| {
            let k: Vec<_> = known.iter().map(|k| s.spawn(|| self.hello(&k.addr, &k.cookie).ok())).collect();
            // a computer announces every network it is on; the first address that answers is the one to use
            let h: Vec<_> = heard.iter().map(|at| s.spawn(|| at.iter().find_map(|a| Some((a.clone(), self.hello(a, "").ok()?))))).collect();
            (k.into_iter().map(|t| t.join().ok().flatten()).collect::<Vec<_>>(), h.into_iter().filter_map(|t| t.join().ok().flatten()).collect::<Vec<_>>())
        });
        let mut rows: Vec<Row> = vec![];
        for (mut k, mut said) in known.into_iter().zip(known_said) {
            // the computer at the old address may be another one by now
            said = said.filter(|h| h.id == k.id);
            if said.is_none() {
                if let Some((addr, _)) = heard_said.iter().find(|(_, h)| h.id == k.id) {
                    k.addr = addr.clone();
                    said = self.hello(addr, &k.cookie).ok();
                    self.with(|b| b.put(k.clone()))?;
                }
            }
            rows.push(row(&k.id, &k.name, &k.addr, true, said));
        }
        for (addr, h) in heard_said {
            if !h.id.is_empty() && !rows.iter().any(|r| r.id == h.id) {
                rows.push(row(&h.id.clone(), &h.name.clone(), &addr, false, Some(h)));
            }
        }
        rows.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
        Ok(rows)
    }

    fn pair(&self, addr: &str, code: &str) -> Result<Row> {
        let body = serde_json::to_vec(&serde_json::json!({ "code": code }))?;
        let r = self.ask(addr, "", "POST", "/pair", &body, ANSWER)?;
        if r.status != 200 {
            bail!("{}", String::from_utf8_lossy(&r.body));
        }
        let cookie = r.header("set-cookie").and_then(|c| c.split(';').next()).context("the radio sent no key")?.to_string();
        let h = self.hello(addr, &cookie)?;
        self.with(|b| b.put(Known { id: h.id.clone(), name: h.name.clone(), addr: addr.into(), cookie }))?;
        Ok(row(&h.id.clone(), &h.name.clone(), addr, true, Some(h)))
    }
}

impl Hello {
    fn older(&self) -> bool {
        serve::calls::names().iter().any(|n| !self.calls.iter().any(|c| c == n))
    }
}

fn row(id: &str, name: &str, addr: &str, known: bool, said: Option<Hello>) -> Row {
    let answers = said.is_some();
    let h = said.unwrap_or_default();
    let older = answers && h.older();
    Row {
        id: id.into(),
        name: if h.name.is_empty() { name.into() } else { h.name },
        addr: addr.into(),
        known,
        paired: h.paired,
        answers,
        device: h.device,
        on: h.on,
        listening: h.listening,
        fits: !answers || h.api == serve::API,
        older,
    }
}

pub async fn apart<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// The other computer's radio this window uses; none for this computer's own.
#[tauri::command]
pub fn radio_now(radios: State<Arc<Radios>>) -> Option<Now> {
    radios.with(|b| b.current.as_ref().and_then(|id| b.get(id)).map(|k| Now { api: serve::API, id: k.id.clone(), name: k.name.clone(), addr: k.addr.clone() })).ok().flatten()
}

#[tauri::command]
pub async fn radios(radios: State<'_, Arc<Radios>>) -> Result<Found, String> {
    let r = radios.inner().clone();
    apart(move || {
        let rows = r.rows()?;
        Ok(Found { here: radio::device::RtlSdr::plugged_in(), current: r.with(|b| b.current.clone())?, rows })
    })
    .await
}

/// Whether the radio in use lacks something this app asks for. Asked each time the page joins, so an update there shows.
#[tauri::command]
pub async fn radio_older(radios: State<'_, Arc<Radios>>, id: String) -> Result<bool, String> {
    let r = radios.inner().clone();
    apart(move || {
        let k = r.with(|b| b.get(&id).cloned())?.context("not a radio this computer knows")?;
        Ok(r.hello(&k.addr, &k.cookie)?.older())
    })
    .await
}

/// Who answers at an address somebody typed.
#[tauri::command]
pub async fn radio_at(radios: State<'_, Arc<Radios>>, typed: String) -> Result<Row, String> {
    let r = radios.inner().clone();
    apart(move || {
        let addr = address(&typed)?;
        let h = r.hello(&addr, "").map_err(|e| if e.to_string().contains("not a Squelch") { e } else { anyhow::anyhow!("Nothing answers at {addr}. Start it there with: squelch serve") })?;
        // paired before, perhaps under another address
        let known = r.with(|b| b.get(&h.id).cloned())?;
        if let Some(k) = known {
            let again = r.hello(&addr, &k.cookie)?;
            if again.paired {
                r.with(|b| b.put(Known { addr: addr.clone(), ..k }))?;
            }
            return Ok(row(&h.id, &h.name, &addr, true, Some(again)));
        }
        Ok(row(&h.id.clone(), &h.name.clone(), &addr, false, Some(h)))
    })
    .await
}

#[tauri::command]
pub async fn pair_radio(radios: State<'_, Arc<Radios>>, addr: String, code: String) -> Result<Row, String> {
    let r = radios.inner().clone();
    apart(move || r.pair(&address(&addr)?, &code)).await
}

/// The page loads again after this, with the other radio. This computer's own dongle is let go.
#[tauri::command]
pub async fn pick_radio(app: State<'_, crate::App>, radios: State<'_, Arc<Radios>>, speaker: State<'_, Arc<Speaker>>, id: Option<String>) -> Result<(), String> {
    speaker.hush(radios.inner());
    let r = radios.inner().clone();
    let away = id.is_some();
    apart(move || {
        r.with(|b| {
            if id.as_ref().is_some_and(|id| b.get(id).is_none()) {
                bail!("This computer does not know that radio.");
            }
            b.current = id;
            Ok(())
        })?
    })
    .await?;
    if away {
        app.stop();
    }
    Ok(())
}

#[tauri::command]
pub fn forget_radio(radios: State<Arc<Radios>>, id: String) -> Result<(), String> {
    radios
        .with(|b| {
            b.known.retain(|k| k.id != id);
            if b.current.as_ref() == Some(&id) {
                b.current = None;
            }
        })
        .map_err(|e| format!("{e:#}"))
}

/// One request of the page to the radio `id`, as that radio's own page would send it.
#[tauri::command]
pub async fn radio_ask(radios: State<'_, Arc<Radios>>, id: String, method: String, path: String, body: String) -> Result<Answer, String> {
    let r = radios.inner().clone();
    apart(move || {
        if !matches!(method.as_str(), "GET" | "POST") || !path.starts_with('/') || !path.bytes().all(|b| b.is_ascii_graphic()) {
            bail!("not a request for a radio");
        }
        let k = r.with(|b| b.get(&id).cloned())?.context("This computer does not know that radio.")?;
        let a = r.ask(&k.addr, &k.cookie, &method, &path, body.as_bytes(), ANSWER)?;
        Ok(Answer { status: a.status, body: base64::engine::general_purpose::STANDARD.encode(&a.body) })
    })
    .await
}

/// One of the radio's recordings, whole; its name without any folder.
pub fn recording(r: &Radios, id: &str, file: &str) -> Result<(String, Vec<u8>)> {
    let name = file.rsplit(['/', '\\']).next().unwrap_or("").to_string();
    radio::playback::parse_name(&name).context("no such recording")?;
    let k = r.with(|b| b.get(id).cloned())?.context("This computer does not know that radio.")?;
    let a = r.ask(&k.addr, &k.cookie, "GET", &format!("/recordings/{}", name.replace(' ', "%20")), &[], ANSWER)?;
    if a.status != 200 {
        bail!("{}", String::from_utf8_lossy(&a.body));
    }
    Ok((name, a.body))
}

/// Copies one of the radio's recordings into this computer's own recordings folder; says where.
#[tauri::command]
pub async fn keep_recording(radios: State<'_, Arc<Radios>>, id: String, file: String) -> Result<String, String> {
    let r = radios.inner().clone();
    apart(move || {
        let (name, bytes) = recording(&r, &id, &file)?;
        let to = radio::record::dir().join(&name);
        std::fs::create_dir_all(radio::record::dir())?;
        std::fs::write(&to, &bytes).with_context(|| format!("writing {}", to.display()))?;
        Ok(to.display().to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_address_as_people_type_it() {
        for (typed, is) in [("anchor", "anchor:7355"), (" http://anchor:8000/ ", "anchor:8000"), ("10.0.1.5", "10.0.1.5:7355"), ("fd00::2", "[fd00::2]:7355"), ("[fd00::2]:80", "[fd00::2]:80")] {
            assert_eq!(address(typed).unwrap(), is);
        }
        for bad in ["", "a b", "anchor/x", "a\r\nHost: b"] {
            assert!(address(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_radio_that_lacks_a_call_is_older() {
        let all: Vec<String> = serve::calls::names().iter().map(|n| n.to_string()).collect();
        let older = |calls: &[String]| row("1", "a", "a:1", true, Some(Hello { api: serve::API, calls: calls.to_vec(), ..Default::default() })).older;
        assert!(!older(&all));
        assert!(!older(&[all.clone(), vec!["from_the_future".into()]].concat()));
        assert!(older(&all[1..]));
        // one from before radios said what they answer
        assert!(older(&[]));
        assert!(!row("1", "a", "a:1", true, None).older);
    }

    #[test]
    fn a_pairing_replaces_the_one_before_it() {
        let mut b = Book::default();
        let k = |addr: &str| Known { id: "1".into(), addr: addr.into(), ..Default::default() };
        b.put(k("a"));
        b.put(k("b"));
        assert_eq!(b.known, vec![k("b")]);
    }

    #[test]
    fn asks_as_the_radios_own_page_and_keeps_the_connection() {
        use crate::serve::http;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            http::run(listener, |req, body| {
                let sent = body.read(1000).unwrap();
                let ok = req.same_origin() && req.header("x-squelch") == Some("1") && req.cookie("squelch_1") == Some("k");
                http::Response::new("text/plain", if ok { sent } else { b"no".to_vec() }).with("Set-Cookie", "squelch_1=new; Path=/")
            })
        });
        let r = Radios::default();
        for say in ["one", "two", ""] {
            let a = r.ask(&addr, "squelch_1=k", "POST", "/call/x?v=1", say.as_bytes(), ANSWER).unwrap();
            assert_eq!((a.status, a.body.as_slice()), (200, say.as_bytes()));
            assert_eq!(a.header("set-cookie"), Some("squelch_1=new; Path=/"));
        }
        assert_eq!(locked(&r.idle).len(), 1);
        assert!(r.hello(&addr, "").unwrap_err().to_string().contains("not a Squelch radio"));
    }
}
