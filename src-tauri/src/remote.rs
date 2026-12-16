//! The desktop window as a listener on another computer's radio (`squelch serve` there).
//! The page cannot reach the other computer itself (its CSP, cookies and `Origin` all belong to the window), so it
//! hands each request to `radio_ask`, which adds what the radio expects from its own page.
//! `radios.json` in the state directory keeps the radios this computer may use, readable by this user only.

use crate::serve::{self, http::Conn};
use anyhow::{bail, Context, Result};
use base64::Engine as _;
use mdns_sd::{IfKind, ServiceDaemon, ServiceEvent};
use radio::audio::AudioOut;
use radio::demod::AUDIO_RATE;
use radio::playback::{Player, Playing};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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
/// No sound device: asked again after this long.
const SPEAKER_RETRY: Duration = Duration::from_secs(5);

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

fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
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

    /// One request, on a connection kept from an earlier one when there is one.
    fn ask(&self, addr: &str, cookie: &str, method: &str, path: &str, body: &[u8], wait: Duration) -> Result<serve::http::Reply> {
        let head = format!(
            "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\nUser-Agent: {}\r\nx-squelch: 1\r\nContent-Type: application/json\r\n{}Content-Length: {}\r\n\r\n",
            agent(),
            if cookie.is_empty() { String::new() } else { format!("Cookie: {cookie}\r\n") },
            body.len()
        );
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

fn row(id: &str, name: &str, addr: &str, known: bool, said: Option<Hello>) -> Row {
    let answers = said.is_some();
    let h = said.unwrap_or_default();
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
    }
}

async fn apart<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T, String> {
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
pub async fn pick_radio(app: State<'_, crate::App>, radios: State<'_, Arc<Radios>>, id: Option<String>) -> Result<(), String> {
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

/// The other radio's sound, played by the shell as this computer's own is: WebKit on Linux has no sound without extra
/// GStreamer packages.
pub struct Speaker(Mutex<Out>);

struct Out {
    out: Option<AudioOut>,
    volume: f32,
    failed: Option<Instant>,
    /// A recording, in place of the live sound.
    roll: Option<Roll>,
    /// Counts the recordings asked for, so one that arrives late does not play over a newer one.
    asked: u64,
}

/// Decoded this far ahead of what is heard; between the lead and the most `AudioOut::open_for_pieces` keeps.
const AHEAD: f64 = 0.5;
const ROLL_EVERY: Duration = Duration::from_millis(100);
/// The speaker forgets its queue at its next callback, so nothing new may be queued before that.
const CLEARED_IN: Duration = Duration::from_millis(100);

/// A recording of the other radio, played here. The page is told what is heard, which is behind what is decoded.
struct Roll {
    player: Player,
    /// What was heard when it last started or stopped, seconds.
    from: f64,
    /// Since when it plays on from there; none while paused.
    since: Option<Instant>,
}

impl Roll {
    fn info(&self) -> Playing {
        let p = self.player.info();
        let secs = (self.from + self.since.map_or(0.0, |t| t.elapsed().as_secs_f64())).min(p.len_secs);
        Playing { secs, paused: self.since.is_none(), done: secs >= p.len_secs, ..p }
    }
    fn rolling(&self) -> bool {
        let i = self.info();
        !i.paused && !i.done
    }
    /// What has to be queued by now.
    fn due(&mut self) -> Vec<f32> {
        let mut out = Vec::new();
        if let Some(t) = self.since.filter(|t| *t <= Instant::now()) {
            let want = self.from + t.elapsed().as_secs_f64() + AHEAD - self.player.info().secs;
            self.player.fill(&mut out, (want.max(0.0) * AUDIO_RATE as f64) as usize);
        }
        out
    }
    fn go(&mut self, secs: f64, play: bool) -> Result<()> {
        self.from = secs.clamp(0.0, self.player.info().len_secs);
        self.since = play.then(|| Instant::now() + CLEARED_IN);
        self.player.seek(self.from)
    }
}

impl Out {
    fn push(&mut self, samples: &[f32]) {
        if samples.is_empty() || self.failed.is_some_and(|t| t.elapsed() < SPEAKER_RETRY) {
            return;
        }
        if self.out.is_none() {
            match AudioOut::open_for_pieces() {
                Ok(a) => (self.out, self.failed) = (Some(a), None),
                Err(e) => {
                    eprintln!("no sound: {e:#}");
                    self.failed = Some(Instant::now());
                }
            }
        }
        if let Some(a) = &self.out {
            a.push(samples, self.volume);
        }
    }
    fn clear(&self) {
        if let Some(a) = &self.out {
            a.clear();
        }
    }
}

impl Default for Speaker {
    fn default() -> Self {
        Speaker(Mutex::new(Out { out: None, volume: 0.7, failed: None, roll: None, asked: 0 }))
    }
}

impl Speaker {
    /// The live sound.
    fn play(&self, pcm: &[u8]) {
        let mut o = locked(&self.0);
        if !o.roll.as_ref().is_some_and(Roll::rolling) {
            let samples: Vec<f32> = pcm.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
            o.push(&samples);
        }
    }

    /// Stops what plays; the number names the recording asked for next.
    fn stop(&self) -> u64 {
        let mut o = locked(&self.0);
        if o.roll.take().is_some() {
            o.clear();
        }
        o.asked += 1;
        o.asked
    }

    /// Plays until another recording is asked for.
    fn roll(self: Arc<Self>, path: &Path, asked: u64) -> Result<()> {
        let mut roll = Roll { player: Player::open(path)?, from: 0.0, since: None };
        roll.go(0.0, true)?;
        {
            let mut o = locked(&self.0);
            if o.asked != asked {
                return Ok(());
            }
            o.clear();
            o.roll = Some(roll);
        }
        std::thread::Builder::new().name("recording".into()).spawn(move || loop {
            {
                let mut o = locked(&self.0);
                if o.asked != asked {
                    return;
                }
                let due = o.roll.as_mut().map(Roll::due).unwrap_or_default();
                o.push(&due);
            }
            std::thread::sleep(ROLL_EVERY);
        })?;
        Ok(())
    }

    fn go(&self, secs: Option<f64>, paused: Option<bool>) -> Result<()> {
        let mut o = locked(&self.0);
        let Some(roll) = &mut o.roll else { return Ok(()) };
        let i = roll.info();
        let done = roll.go(secs.unwrap_or(if i.done { 0.0 } else { i.secs }), !paused.unwrap_or(i.paused));
        o.clear();
        done
    }
}

/// Takes the sound out of a pull's answer (`Radio::pull` in serve/control.rs), leaving a valid one without any.
fn take_sound(body: &mut Vec<u8>) -> Option<Vec<u8>> {
    let len = |at: usize| Some(u32::from_le_bytes(body.get(at..at.checked_add(4)?)?.try_into().ok()?) as usize);
    let at = len(0)?.checked_add(4)?;
    let from = at.checked_add(4)?;
    let to = from.checked_add(len(at)?)?;
    body.get(from..to)?;
    body[at..from].fill(0);
    Some(body.drain(from..to).collect())
}

#[tauri::command]
pub fn radio_volume(speaker: State<'_, Arc<Speaker>>, volume: f32) {
    locked(&speaker.0).volume = volume.clamp(0.0, 1.0);
}

/// One request of the page to the radio `id`, as that radio's own page would send it.
#[tauri::command]
pub async fn radio_ask(radios: State<'_, Arc<Radios>>, speaker: State<'_, Arc<Speaker>>, id: String, method: String, path: String, body: String) -> Result<Answer, String> {
    let r = radios.inner().clone();
    let speaker = speaker.inner().clone();
    apart(move || {
        if !matches!(method.as_str(), "GET" | "POST") || !path.starts_with('/') || !path.bytes().all(|b| b.is_ascii_graphic()) {
            bail!("not a request for a radio");
        }
        let k = r.with(|b| b.get(&id).cloned())?.context("This computer does not know that radio.")?;
        let mut a = r.ask(&k.addr, &k.cookie, &method, &path, body.as_bytes(), ANSWER)?;
        if a.status == 200 && path.starts_with("/feed?") {
            speaker.play(&take_sound(&mut a.body).unwrap_or_default());
        }
        Ok(Answer { status: a.status, body: base64::engine::general_purpose::STANDARD.encode(&a.body) })
    })
    .await
}

/// One of the radio's recordings, whole; its name without any folder.
fn recording(r: &Radios, id: &str, file: &str) -> Result<(String, Vec<u8>)> {
    let name = file.rsplit(['/', '\\']).next().unwrap_or("").to_string();
    radio::playback::parse_name(&name).context("no such recording")?;
    let k = r.with(|b| b.get(id).cloned())?.context("This computer does not know that radio.")?;
    let a = r.ask(&k.addr, &k.cookie, "GET", &format!("/recordings/{}", name.replace(' ', "%20")), &[], ANSWER)?;
    if a.status != 200 {
        bail!("{}", String::from_utf8_lossy(&a.body));
    }
    Ok((name, a.body))
}

/// Plays one of the radio's recordings on this computer in place of the live sound; none stops it.
#[tauri::command]
pub async fn radio_play(radios: State<'_, Arc<Radios>>, speaker: State<'_, Arc<Speaker>>, id: String, file: Option<String>) -> Result<(), String> {
    let (r, speaker) = (radios.inner().clone(), speaker.inner().clone());
    let asked = speaker.stop();
    apart(move || {
        let Some(file) = file else { return Ok(()) };
        let (_, bytes) = recording(&r, &id, &file)?;
        // whole, so a seek needs nothing from the radio; the player opens it again for each seek
        let dir = dirs::cache_dir().context("no cache directory")?.join("squelch");
        std::fs::create_dir_all(&dir)?;
        let (path, part) = (dir.join("playing.opus"), dir.join("playing.part"));
        std::fs::write(&part, bytes)?;
        std::fs::rename(&part, &path)?;
        speaker.roll(&path, asked)
    })
    .await
}

#[tauri::command]
pub fn radio_play_pause(speaker: State<'_, Arc<Speaker>>, paused: bool) -> Result<(), String> {
    speaker.go(None, Some(paused)).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn radio_play_seek(speaker: State<'_, Arc<Speaker>>, secs: f64) -> Result<(), String> {
    speaker.go(Some(secs), None).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn radio_playing(speaker: State<'_, Arc<Speaker>>) -> Option<Playing> {
    locked(&speaker.0).roll.as_ref().map(Roll::info)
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
    fn a_recording_keeps_the_time_of_what_is_heard() {
        let dir = std::env::temp_dir().join(format!("squelch-roll-{}", std::process::id()));
        let rec = radio::record::Recorder::start(dir.clone(), 101.1e6, radio::demod::Mode::Wfm).unwrap();
        rec.push(&vec![0.1; 3 * AUDIO_RATE as usize]);
        drop(rec);
        let path = std::fs::read_dir(&dir).unwrap().next().unwrap().unwrap().path();
        let mut r = Roll { player: Player::open(&path).unwrap(), from: 0.0, since: None };
        assert!(r.info().paused && r.due().is_empty());
        r.go(0.0, true).unwrap();
        // the speaker is still forgetting its queue
        assert!(r.due().is_empty() && r.rolling());
        let ago = |s: f64| Some(Instant::now() - Duration::from_secs_f64(s));
        r.since = ago(1.0);
        let n = r.due().len() as f64 / AUDIO_RATE as f64;
        assert!((n - 1.0 - AHEAD).abs() < 0.05, "{n}");
        assert!((r.info().secs - 1.0).abs() < 0.05);
        r.go(2.0, false).unwrap();
        assert!(r.info().paused && r.info().secs == 2.0 && r.due().is_empty());
        r.go(2.0, true).unwrap();
        r.since = ago(0.8);
        r.due();
        // all of it is decoded, but not yet heard
        assert!(r.player.done && !r.info().done);
        r.since = ago(1.1);
        assert!(r.info().done && !r.rolling());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn takes_the_sound_and_leaves_the_rest() {
        let mut b = [&2u32.to_le_bytes()[..], b"{}", &4u32.to_le_bytes(), &[1, 2, 3, 4], b"feed"].concat();
        assert_eq!(take_sound(&mut b).unwrap(), [1, 2, 3, 4]);
        assert_eq!(b, [&2u32.to_le_bytes()[..], b"{}", &0u32.to_le_bytes(), b"feed"].concat());
        let mut short = [&2u32.to_le_bytes()[..], b"{}", &9u32.to_le_bytes(), b"x"].concat();
        let before = short.clone();
        assert!(take_sound(&mut short).is_none() && short == before);
        assert!(take_sound(&mut vec![1]).is_none());
    }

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
