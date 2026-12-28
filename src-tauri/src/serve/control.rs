//! One radio, several listeners: who is connected, what they share, when the dongle runs and when it rests,
//! and the schedule, which runs with nobody connected.

use crate::{feed, load_schedule};
use crate::feed::Feed;
use super::http::Live;
use radio::aircast::Caster;
use radio::audio::Sound;
use radio::engine::{Command, Engine, Status};
use radio::plans::{self, chrono::Local, Run};
use radio::prefs::{Action, Slot};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};

/// The radio rests this long after the last listener leaves: long enough for a reload or a change of computer.
const REST_AFTER: Duration = Duration::from_secs(120);
/// The radio runs this long before a planned start, so the dongle is open and settled.
const READY_SECS: i64 = 60;
/// A page that has not asked for this long is gone.
const GONE_AFTER: Duration = Duration::from_secs(10);
const MAX_VIEWERS: usize = 32;
/// How often a sound stream with nothing to send checks that its page is still there.
const SOUND_WAIT: Duration = Duration::from_millis(500);
const FEED_WAIT: Duration = Duration::from_millis(500);
/// The page's own defaults, for a schedule that runs before any page has opened.
const DEFAULT_SQUELCH_DB: f32 = 12.0;
/// How far the dongle sits from the tuned frequency, as the page does it: the capture's middle holds a DC spike.
const DC_OFFSET_HZ: f64 = 60_000.0;
/// Two frequencies this near are the same station.
const SAME_HZ: f64 = 1_000.0;
pub const SCHEDULE: &str = "The schedule";

fn now_ms() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What a page wants decoded. Pages differ (one shows planes, another the waterfall), so each want runs while any
/// page has it on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Want {
    Sondes,
    Acars,
    Meters,
    Ships,
    Aprs,
    Ft8,
    Cw,
    Adsb,
    Turns,
    Look,
    Hd,
    Scan,
}

const WANTS: [Want; 12] = [Want::Sondes, Want::Acars, Want::Meters, Want::Ships, Want::Aprs, Want::Ft8, Want::Cw, Want::Adsb, Want::Turns, Want::Look, Want::Hd, Want::Scan];

impl Want {
    fn off(self) -> Command {
        match self {
            Want::Sondes => Command::SetSondes(false),
            Want::Acars => Command::SetAcars(false),
            Want::Meters => Command::SetMeters(false),
            Want::Ships => Command::SetShips(false),
            Want::Aprs => Command::SetAprs(false),
            Want::Ft8 => Command::Ft8Dials(vec![]),
            Want::Cw => Command::SetCw(false),
            Want::Adsb => Command::SetAdsb(false),
            Want::Turns => Command::AirTurns(None),
            Want::Look => Command::BandLook(None),
            Want::Hd => Command::SetHd(None),
            Want::Scan => Command::RepeaterScan { channels: vec![], hold: None },
        }
    }

    /// These move the dongle or choose what plays, so a plan on its frequency holds them off.
    fn moves_the_radio(self) -> bool {
        matches!(self, Want::Turns | Want::Look | Want::Scan)
    }
}

fn same(a: &Command, b: &Command) -> bool {
    format!("{a:?}") == format!("{b:?}")
}

/// The newest want that is not "off", else off.
fn effective(want: Want, held_off: bool, all: &[HashMap<Want, (u64, Command)>]) -> Command {
    let off = want.off();
    if held_off && want.moves_the_radio() {
        return off;
    }
    let asked = all.iter().filter_map(|w| w.get(&want)).filter(|(_, c)| !same(c, &off));
    asked.max_by_key(|(at, _)| *at).map_or(off, |(_, c)| c.clone())
}

/// Everything that can keep the dongle on.
#[derive(Debug, Default)]
struct Need {
    keep_on: bool,
    listeners: usize,
    /// Since the last listener left; none when nobody ever came.
    alone_for: Option<Duration>,
    recording: bool,
    /// Seconds to the next planned start; 0 or less during one.
    plan_in: Option<i64>,
}

impl Need {
    fn on(&self) -> bool {
        self.keep_on || self.listeners > 0 || self.alone_for.is_some_and(|d| d < REST_AFTER) || self.recording || self.plan_in.is_some_and(|s| s <= READY_SECS)
    }
}

struct Viewer {
    name: String,
    feed: Feed,
    state: Mutex<ViewerState>,
}

struct ViewerState {
    last_pull: Instant,
    rows: bool,
    /// Shared values changed by others and not fetched yet, the newest of each.
    shared: BTreeMap<String, Value>,
    events: Vec<Value>,
    /// The radio's state last sent.
    seen: u64,
    /// Not yet given the HD pictures, which the engine reports once.
    fresh: bool,
    wants: HashMap<Want, (u64, Command)>,
}

type Viewers = Arc<Mutex<HashMap<String, Arc<Viewer>>>>;

/// What the engine last said, for the parts that run without a page.
#[derive(Default)]
struct Heard {
    status: Option<(f64, String, Option<String>)>,
    images: Option<Value>,
}

/// A plan that has the radio.
struct Plan {
    run: Run,
    back: Option<(Command, Command)>,
    recording: bool,
    to_record: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct Tuned {
    by: String,
    viewer: String,
    at_ms: u64,
}

struct Control {
    engine: Option<Engine>,
    /// The last engine finishing its files; the next one waits for it.
    closing: Option<std::thread::JoinHandle<()>>,
    /// When the dongle went off or on.
    since: SystemTime,
    tune: Command,
    tuned_hz: f64,
    mode: Command,
    /// Squelch, gain, crystal, site and talkgroup picks: sent again each time the engine starts.
    kept: BTreeMap<&'static str, Command>,
    sent: HashMap<Want, Command>,
    shared: BTreeMap<String, Value>,
    tuned_by: Option<Tuned>,
    clock: u64,
    left: Option<Instant>,
    slots: Vec<Slot>,
    plan: Option<Plan>,
    done: HashSet<String>,
    wake_at: Option<Option<i64>>,
    wake_error: Option<String>,
    hold_to: Option<i64>,
    /// The radio's state as the pages know it, numbered.
    told: (u64, Value),
}

/// How long closing waits for a recording to be written out.
const CLOSE_WAIT: Duration = Duration::from_secs(15);

pub struct Radio {
    pub name: String,
    keep_on: bool,
    control: Mutex<Control>,
    viewers: Viewers,
    heard: Arc<Mutex<Heard>>,
    cast: Caster,
}

impl Radio {
    pub fn new(name: String, keep_on: bool) -> Self {
        let settings = radio::prefs::load_settings().unwrap_or_default();
        let site = settings.location.as_deref().and_then(radio::iss::parse_site);
        let ppm = settings.crystal_ppm.unwrap_or_else(|| super::calls::state_value("ppm.measured").and_then(|v| v.as_f64()).unwrap_or(0.0).round() as i64);
        let squelch = settings.squelch.map_or(DEFAULT_SQUELCH_DB, |s| s as f32);
        let mut kept = BTreeMap::new();
        kept.insert("squelch", Command::SetSquelch((squelch > 0.0).then_some(squelch)));
        kept.insert("ppm", Command::SetPpm(ppm as i32));
        kept.insert("site", Command::SetSite(site.map(|s| (s.lat, s.lon))));
        Radio {
            name,
            keep_on,
            control: Mutex::new(Control {
                engine: None,
                closing: None,
                since: SystemTime::now(),
                tune: Command::Tune { center_hz: 101_100_000.0 + DC_OFFSET_HZ, tuned_hz: 101_100_000.0 },
                tuned_hz: 101_100_000.0,
                mode: Command::SetMode(radio::demod::Mode::Wfm),
                kept,
                sent: HashMap::new(),
                shared: BTreeMap::new(),
                tuned_by: None,
                clock: 0,
                left: None,
                slots: load_schedule().slots,
                plan: None,
                done: HashSet::new(),
                wake_at: None,
                wake_error: None,
                hold_to: None,
                told: (0, Value::Null),
            }),
            viewers: Default::default(),
            heard: Default::default(),
            cast: Caster::default(),
        }
    }

    // ── the engine ──────────────────────────────────────

    /// Opens the dongle and puts it back as it was. The engine's own thread opens it, once an earlier engine has let go,
    /// so a stuck disk or dongle never holds `control`.
    fn start(&self, c: &mut Control) {
        let closing = c.closing.take();
        let (rows, statuses, heard) = (self.viewers.clone(), self.viewers.clone(), self.heard.clone());
        let sound = Sound::Tap(Box::new(self.cast.tap()));
        let on_row = move |row: radio::engine::Row| {
            let bytes = feed::row_bytes(&row);
            for v in locked(&rows).values().filter(|v| locked(&v.state).rows) {
                v.feed.push_row(bytes.clone());
            }
        };
        let on_status = move |mut s: Status| {
            let images = {
                let mut h = locked(&heard);
                h.status = Some((s.tuned_hz, s.device.clone(), s.error.clone()));
                if s.hd.is_none() {
                    h.images = None;
                }
                if let Some(i) = s.hd_images.take() {
                    h.images = serde_json::to_value(i).ok();
                    // everyone gets the new ones
                    locked(&statuses).values().for_each(|v| locked(&v.state).fresh = true);
                }
                h.images.clone()
            };
            let Ok(plain) = serde_json::to_vec(&s) else { return };
            let mut full = None;
            for v in locked(&statuses).values() {
                let fresh = std::mem::take(&mut locked(&v.state).fresh);
                let body = match (&images, fresh) {
                    (Some(i), true) => full.get_or_insert_with(|| {
                        let mut all = serde_json::to_value(&s).unwrap_or_default();
                        all["hd_images"] = i.clone();
                        serde_json::to_vec(&all).unwrap_or_default()
                    }),
                    _ => &plain,
                };
                v.feed.set_status(body.clone());
            }
        };
        let engine = Engine::start_with(
            Some(sound),
            move || {
                if let Some(t) = closing {
                    let _ = t.join();
                }
                Engine::open_source()
            },
            on_row,
            on_status,
        );
        engine.send(c.mode.clone());
        engine.send(c.tune.clone());
        for cmd in c.kept.values() {
            engine.send(cmd.clone());
        }
        c.engine = Some(engine);
        c.sent.clear();
        c.since = SystemTime::now();
        self.settle_wants(c);
    }

    fn stop(&self, c: &mut Control) {
        c.since = SystemTime::now();
        let Some(engine) = c.engine.take() else { return };
        // dropping it waits for the files being written
        let heard = self.heard.clone();
        c.closing = Some(std::thread::spawn(move || {
            drop(engine);
            *locked(&heard) = Heard::default();
        }));
    }

    fn send(&self, c: &Control, cmd: Command) {
        if let Some(e) = &c.engine {
            e.send(cmd);
        }
    }

    /// Runs each decoder while any page wants it.
    fn settle_wants(&self, c: &mut Control) {
        let all: Vec<_> = locked(&self.viewers).values().map(|v| locked(&v.state).wants.clone()).collect();
        let held_off = c.plan.as_ref().is_some_and(|p| (p.run.slot.mhz * 1e6 - c.tuned_hz).abs() < SAME_HZ);
        for want in WANTS {
            let cmd = effective(want, held_off, &all);
            let before = c.sent.get(&want).cloned().unwrap_or_else(|| want.off());
            if same(&before, &cmd) {
                continue;
            }
            self.send(c, cmd.clone());
            // what moved the dongle leaves it where it was
            if want.moves_the_radio() && same(&cmd, &want.off()) {
                self.send(c, c.tune.clone());
            }
            c.sent.insert(want, cmd);
        }
    }

    // ── what pages ask for ──────────────────────────────

    pub fn want(&self, viewer: &str, want: Want, cmd: Command) {
        let mut c = locked(&self.control);
        c.clock += 1;
        let at = c.clock;
        if let Some(v) = locked(&self.viewers).get(viewer) {
            locked(&v.state).wants.insert(want, (at, cmd));
        }
        self.settle_wants(&mut c);
    }

    pub fn tune(&self, viewer: &str, by: &str, center_hz: f64, tuned_hz: f64) {
        if !center_hz.is_finite() || !tuned_hz.is_finite() {
            return;
        }
        let mut c = locked(&self.control);
        let moved = (tuned_hz - c.tuned_hz).abs() > 1.0;
        c.tune = Command::Tune { center_hz, tuned_hz };
        c.tuned_hz = tuned_hz;
        if moved || c.tuned_by.is_none() {
            c.tuned_by = Some(Tuned { by: by.into(), viewer: viewer.into(), at_ms: now_ms() });
        }
        self.send(&c, c.tune.clone());
        self.share_in(&mut c, viewer, "tune", json!({ "center": center_hz, "tuned": tuned_hz }));
        self.settle_wants(&mut c);
    }

    pub fn set_mode(&self, viewer: &str, mode: radio::demod::Mode) {
        let mut c = locked(&self.control);
        c.mode = Command::SetMode(mode);
        self.send(&c, c.mode.clone());
        self.share_in(&mut c, viewer, "mode", json!(mode));
    }

    /// A setting the radio keeps: sent on only when it changes, since every page sends its own copy as it opens.
    pub fn keep(&self, viewer: &str, what: &'static str, cmd: Command, value: Value) {
        let mut c = locked(&self.control);
        if c.kept.get(what).is_none_or(|k| !same(k, &cmd)) {
            c.kept.insert(what, cmd.clone());
            self.send(&c, cmd);
        }
        self.share_in(&mut c, viewer, what, value);
    }

    pub fn record(&self, on: bool) {
        self.send(&locked(&self.control), Command::Record(on));
    }

    /// Record both ship channels on this computer (`ais::tape`).
    pub fn ships_tape(&self, on: bool) {
        self.send(&locked(&self.control), Command::SetShipsTape(on));
    }

    /// A value every page follows; the others hear of it with their next pull.
    pub fn share(&self, viewer: &str, key: &str, value: Value) {
        self.share_in(&mut locked(&self.control), viewer, key, value);
    }

    fn share_in(&self, c: &mut Control, viewer: &str, key: &str, value: Value) {
        if c.shared.get(key) == Some(&value) {
            return;
        }
        for (id, v) in locked(&self.viewers).iter() {
            if id != viewer {
                locked(&v.state).shared.insert(key.into(), value.clone());
            }
        }
        c.shared.insert(key.into(), value);
    }

    pub fn shared(&self) -> Value {
        json!(locked(&self.control).shared)
    }

    /// Something every page hears, such as a file that changed.
    pub fn tell(&self, name: &str, payload: Value) {
        for v in locked(&self.viewers).values() {
            let mut s = locked(&v.state);
            // only the newest of each matters
            s.events.retain(|e| e["name"] != name);
            s.events.push(json!({ "name": name, "payload": payload }));
        }
    }

    /// The page's pull: a `u32` length and JSON (`shared`, `events`, `radio`, each only when there is something), a
    /// then what `Feed::take` gives. Little endian.
    pub fn pull(&self, id: &str, name: &str, rows: bool) -> Option<Vec<u8>> {
        let (viewer, new) = {
            let mut all = locked(&self.viewers);
            if !all.contains_key(id) && all.len() >= MAX_VIEWERS {
                return None;
            }
            let new = !all.contains_key(id);
            let v = all.entry(id.into()).or_insert_with(|| {
                let state = ViewerState { last_pull: Instant::now(), rows, shared: BTreeMap::new(), events: vec![], seen: 0, fresh: true, wants: HashMap::new() };
                Arc::new(Viewer { name: name.into(), feed: Feed::default(), state: Mutex::new(state) })
            });
            (v.clone(), new)
        };
        {
            let mut s = locked(&viewer.state);
            (s.last_pull, s.rows) = (Instant::now(), rows);
        }
        // a listener arriving wakes the radio at once
        if new {
            self.tick();
        }
        let body = viewer.feed.take(FEED_WAIT);
        let told = locked(&self.control).told.clone();
        let mut s = locked(&viewer.state);
        s.last_pull = Instant::now();
        let mut extra = Map::new();
        if !s.shared.is_empty() {
            extra.insert("shared".into(), json!(std::mem::take(&mut s.shared)));
        }
        if !s.events.is_empty() {
            extra.insert("events".into(), json!(std::mem::take(&mut s.events)));
        }
        if s.seen != told.0 {
            s.seen = told.0;
            extra.insert("radio".into(), told.1);
        }
        drop(s);
        let extra = if extra.is_empty() { vec![] } else { serde_json::to_vec(&extra).unwrap_or_default() };
        let mut out = Vec::with_capacity(4 + extra.len() + body.len());
        out.extend_from_slice(&(extra.len() as u32).to_le_bytes());
        out.extend_from_slice(&extra);
        out.extend_from_slice(&body);
        Some(out)
    }

    /// The sound, for a page that pulls: `None` for one that does not. It goes on while that page pulls.
    pub fn sound(&self, id: &str, pcm: bool) -> Option<Live> {
        if !locked(&self.viewers).contains_key(id) {
            return None;
        }
        let (line, viewers, id) = (self.cast.listen(pcm), self.viewers.clone(), id.to_string());
        Some(Box::new(move |out| {
            while locked(&viewers).contains_key(&id) {
                match line.next(SOUND_WAIT) {
                    Some(p) => out.write_all(&p)?,
                    None => break,
                }
            }
            Ok(())
        }))
    }

    // ── the schedule and resting ────────────────────────

    pub fn set_slots(&self, slots: Vec<Slot>) {
        locked(&self.control).slots = slots;
    }

    /// "Stay here after": the plan no longer gives the radio back.
    pub fn plan_stay(&self) {
        if let Some(p) = &mut locked(&self.control).plan {
            p.back = None;
        }
    }

    pub fn plan_end(&self) {
        let mut c = locked(&self.control);
        self.end_plan(&mut c);
    }

    fn start_plan(&self, c: &mut Control, run: Run) {
        c.done.insert(run.key());
        let hz = (run.slot.mhz * 1e6).round();
        let back = run.slot.go_back.then(|| (c.tune.clone(), c.mode.clone()));
        let to_record = run.slot.action == Action::Record && !radio::record::info().recording;
        self.go_to(c, Command::Tune { center_hz: hz + DC_OFFSET_HZ, tuned_hz: hz }, Command::SetMode(run.slot.mode));
        c.plan = Some(Plan { run, back, recording: false, to_record });
        self.settle_wants(c);
    }

    fn end_plan(&self, c: &mut Control) {
        let Some(p) = c.plan.take() else { return };
        if p.recording {
            self.send(c, Command::Record(false));
        }
        // moved away by hand: stay where they went
        if let (Some((tune, mode)), true) = (p.back, (c.tuned_hz - p.run.slot.mhz * 1e6).abs() < SAME_HZ) {
            self.go_to(c, tune, mode);
        }
        self.settle_wants(c);
    }

    fn go_to(&self, c: &mut Control, tune: Command, mode: Command) {
        let (Command::Tune { center_hz, tuned_hz }, Command::SetMode(m)) = (&tune, &mode) else { return };
        // no band: each page works out which one holds the frequency
        self.share_in(c, "", "band", Value::Null);
        self.share_in(c, "", "mode", json!(m));
        self.share_in(c, "", "tune", json!({ "center": center_hz, "tuned": tuned_hz }));
        c.tuned_hz = *tuned_hz;
        c.tuned_by = Some(Tuned { by: SCHEDULE.into(), viewer: String::new(), at_ms: now_ms() });
        self.send(c, mode.clone());
        self.send(c, tune.clone());
        (c.tune, c.mode) = (tune, mode);
    }

    /// Runs plans, starts and stops the dongle, and forgets pages that are gone. Called several times a second.
    pub fn tick(&self) {
        let mut c = locked(&self.control);
        let c = &mut *c;
        let (listeners, ids, gone) = {
            let mut all = locked(&self.viewers);
            let before = all.len();
            all.retain(|_, v| locked(&v.state).last_pull.elapsed() < GONE_AFTER);
            let mut names: Vec<String> = all.values().map(|v| v.name.clone()).collect();
            names.sort();
            let mut ids: Vec<String> = all.keys().cloned().collect();
            ids.sort();
            (names, ids, before != all.len())
        };
        if gone {
            self.settle_wants(c);
            if listeners.is_empty() {
                c.left = Some(Instant::now());
            }
        }

        let now = Local::now();
        if c.plan.as_ref().is_some_and(|p| now >= p.run.end) {
            self.end_plan(c);
        }
        if c.plan.is_none() {
            if let Some(run) = plans::open(&c.slots, now).into_iter().find(|r| !c.done.contains(&r.key())) {
                self.start_plan(c, run);
            }
        }
        let plan_in = match &c.plan {
            Some(_) => Some(0),
            None => plans::next(&c.slots, now).map(|r| (r.start - now).num_seconds()),
        };
        let need = Need {
            keep_on: self.keep_on,
            listeners: listeners.len(),
            alone_for: c.left.map(|t| t.elapsed()),
            recording: radio::record::info().recording,
            plan_in,
        };
        match (need.on(), c.engine.is_some()) {
            (true, false) => self.start(c),
            (false, true) => self.stop(c),
            _ => {}
        }
        // only once the engine is on the plan's frequency, so the file has it in its name and nothing from before
        let heard_hz = locked(&self.heard).status.as_ref().map(|s| s.0);
        let mut begin = false;
        if let Some(p) = c.plan.as_mut().filter(|p| p.to_record) {
            if heard_hz.is_some_and(|hz| (hz - p.run.slot.mhz * 1e6).abs() < SAME_HZ) {
                (p.to_record, p.recording, begin) = (false, true, true);
            }
        }
        if begin {
            self.send(c, Command::Record(true));
        }
        self.keep_awake(c, now);

        let plan = c.plan.as_ref().map(|p| {
            let s = &p.run.slot;
            json!({ "name": s.name, "mhz": s.mhz, "mode": s.mode, "action": s.action, "start_ms": p.run.start.timestamp_millis(), "end_ms": p.run.end.timestamp_millis(), "back": p.back.is_some(), "recording": p.recording })
        });
        // one page runs what tunes by itself (an airport's busy channel, a found control channel): whoever tuned last, else any
        let lead = c.tuned_by.as_ref().map(|t| &t.viewer).filter(|v| ids.contains(v)).or(ids.first());
        let told = json!({ "name": self.name, "listeners": listeners, "lead": lead, "tuned": c.tuned_by, "plan": plan, "recording": radio::record::info().recording, "wake_error": c.wake_error });
        if told != c.told.1 {
            c.told = (c.told.0 + 1, told);
        }
    }

    /// Sets the wake alarm ahead of the next plan and keeps the computer up through one.
    fn keep_awake(&self, c: &mut Control, now: plans::chrono::DateTime<Local>) {
        let at = plans::next_wake(&c.slots, now);
        // while it can't, keep trying: the setup command runs in a terminal and nothing tells us when it is done
        if c.wake_at != Some(at) || (c.wake_error.is_some() && now.timestamp() % 5 == 0) {
            c.wake_at = Some(at);
            c.wake_error = crate::set_wake(at).err();
        }
        let until = plans::awake_until(&c.slots, now).map(|t| t.timestamp());
        if until != c.hold_to {
            c.hold_to = until;
            crate::hold_awake(until.map_or(0, |t| (t - now.timestamp()).max(1) as u32));
        }
    }

    pub fn wake_error(&self) -> Option<String> {
        locked(&self.control).wake_error.clone()
    }

    /// For `squelch serve --status`.
    pub fn report(&self) -> Value {
        let c = locked(&self.control);
        let heard = locked(&self.heard);
        let next = plans::next(&c.slots, Local::now());
        json!({
            "name": self.name,
            "on": c.engine.is_some(),
            "since_ms": c.since.duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
            "keep_on": self.keep_on,
            "listeners": c.told.1["listeners"],
            "recording": radio::record::info().recording,
            "tuned_hz": c.tuned_hz,
            "device": heard.status.as_ref().map(|s| &s.1),
            "error": heard.status.as_ref().and_then(|s| s.2.as_ref()),
            "plan": c.plan.as_ref().map(|p| &p.run.slot.name),
            "next": next.map(|r| json!({ "name": r.slot.name, "start_ms": r.start.timestamp_millis() })),
        })
    }

    /// Stops the dongle, so a recording in progress ends as a whole file.
    pub fn close(&self) {
        let closing = {
            let mut c = locked(&self.control);
            self.stop(&mut c);
            c.closing.take()
        };
        let _ = radio::wake::hold(0);
        let since = Instant::now();
        while closing.as_ref().is_some_and(|t| !t.is_finished()) {
            if since.elapsed() > CLOSE_WAIT {
                eprintln!("the radio does not stop; leaving it");
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_dongle_runs_only_while_something_needs_it() {
        let need = Need::default;
        // started with the computer and nobody came
        assert!(!need().on());
        assert!(Need { listeners: 1, ..need() }.on());
        assert!(Need { alone_for: Some(Duration::from_secs(119)), ..need() }.on());
        assert!(!Need { alone_for: Some(REST_AFTER), ..need() }.on());
        assert!(Need { recording: true, ..need() }.on());
        assert!(Need { plan_in: Some(60), ..need() }.on());
        assert!(!Need { plan_in: Some(61), ..need() }.on());
        assert!(Need { keep_on: true, ..need() }.on());
    }

    #[test]
    fn a_decoder_runs_while_any_page_wants_it() {
        let page = |at: u64, c: Command| HashMap::from([(Want::Hd, (at, c))]);
        let on = |r: &Command| matches!(r, Command::SetHd(Some(_)));
        // one page leaving the band does not silence it for the other
        assert!(on(&effective(Want::Hd, false, &[page(1, Command::SetHd(Some(0))), page(2, Command::SetHd(None))])));
        assert!(!on(&effective(Want::Hd, false, &[page(2, Command::SetHd(None))])));
        let two = [page(1, Command::SetHd(Some(0))), page(2, Command::SetHd(Some(1)))];
        assert!(matches!(effective(Want::Hd, false, &two), Command::SetHd(Some(1))));
    }

    #[test]
    fn a_plan_holds_off_what_would_move_the_dongle() {
        let w = [HashMap::from([(Want::Turns, (1, Command::AirTurns(Some((1.0, 1.0)))))])];
        assert!(matches!(effective(Want::Turns, true, &w), Command::AirTurns(None)));
        assert!(matches!(effective(Want::Turns, false, &w), Command::AirTurns(Some(_))));
    }
}
