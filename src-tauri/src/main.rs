// The window shell: wires the radio engine to the web UI.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod feed;
mod remote;
mod serve;
mod speaker;

use feed::Feed;
use radio::bands::{BandPlan, Bookmark};
use radio::demod::Mode;
use radio::device::Gain;
use radio::engine::{Command, Engine, Status, BELOW_FLOOR_DB, FFT_SIZE, RANGE_DB, SAMPLE_RATE};
use radio::prefs::{self, Slot};
use radio::repeaters::{in_state, nearby, within, Repeater, Repeaters, MAP_KM, NEARBY_KM};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use base64::Engine as _;
use tauri::{Emitter, State};

#[derive(Default)]
struct App {
    engine: Mutex<Option<Engine>>,
    feed: Arc<Feed>,
    /// Last gain, volume and squelch asked for, replayed on each start: the UI sends them before the engine exists.
    settings: Mutex<Settings>,
}

impl App {
    /// Lets the dongle go, whole recording files first.
    fn stop(&self) {
        *self.engine.lock().unwrap() = None;
    }
}

#[derive(Default)]
struct Settings {
    gain: Option<Command>,
    volume: Option<Command>,
    squelch: Option<Command>,
    ppm: Option<Command>,
}

impl Settings {
    fn commands(&self) -> impl Iterator<Item = Command> + '_ {
        [&self.gain, &self.volume, &self.squelch, &self.ppm].into_iter().flatten().cloned()
    }
}

#[derive(Serialize)]
struct Setup {
    sample_rate: u32,
    fft_size: usize,
    below_floor_db: f32,
    range_db: f32,
}

#[derive(Serialize, Clone)]
struct Bands {
    plan: BandPlan,
    path: Option<String>,
    error: Option<String>,
}

fn load_bands() -> Bands {
    match BandPlan::load() {
        Ok((plan, path)) => Bands { plan, path: path.map(|p| p.display().to_string()), error: None },
        Err(e) => Bands {
            plan: BandPlan::parse(radio::bands::DEFAULT_BANDS).expect("default bands parse"),
            path: BandPlan::path().map(|p| p.display().to_string()),
            error: Some(format!("{e:#}")),
        },
    }
}

#[tauri::command]
fn setup() -> Setup {
    Setup { sample_rate: SAMPLE_RATE, fft_size: FFT_SIZE, below_floor_db: BELOW_FLOOR_DB, range_db: RANGE_DB }
}

#[tauri::command]
fn bands() -> Bands {
    load_bands()
}

/// Add or change a bookmark in the bands file (found by its frequency in band `band`), keeping the
/// rest of the file as the user wrote it. Returns the list as now read, so the page need not wait
/// for the file poll.
#[tauri::command]
fn save_bookmark(band: String, bookmark: Bookmark) -> Result<Bands, String> {
    radio::bands::edit_file(|t| radio::bands::upsert_bookmark(t, &band, &bookmark)).map_err(|e| format!("{e:#}"))?;
    Ok(load_bands())
}

#[tauri::command]
fn delete_bookmark(band: String, mhz: f64) -> Result<Bands, String> {
    radio::bands::edit_file(|t| radio::bands::remove_bookmark(t, &band, mhz)).map_err(|e| format!("{e:#}"))?;
    Ok(load_bands())
}

#[derive(Serialize, Clone)]
struct ScheduleFile {
    slots: Vec<Slot>,
    path: Option<String>,
    error: Option<String>,
}

fn load_schedule() -> ScheduleFile {
    let path = prefs::schedule_path().map(|p| p.display().to_string());
    match prefs::load_schedule() {
        Ok(slots) => ScheduleFile { slots, path, error: None },
        Err(e) => ScheduleFile { slots: vec![], path, error: Some(format!("schedule file: {e:#}")) },
    }
}

#[derive(Serialize, Clone)]
struct SettingsFile {
    settings: prefs::Settings,
    path: Option<String>,
    error: Option<String>,
}

fn load_settings() -> SettingsFile {
    let path = prefs::settings_path().map(|p| p.display().to_string());
    match prefs::load_settings() {
        Ok(settings) => SettingsFile { settings, path, error: None },
        Err(e) => SettingsFile { settings: Default::default(), path, error: Some(format!("settings file: {e:#}")) },
    }
}

#[tauri::command]
fn schedule() -> ScheduleFile {
    load_schedule()
}

/// Returns the list as now read, with new slots' places in the file.
#[tauri::command]
fn save_schedule(slots: Vec<Slot>) -> Result<ScheduleFile, String> {
    prefs::save_schedule(&slots).map_err(|e| format!("{e:#}"))?;
    Ok(load_schedule())
}

/// Wake the computer at this time (seconds since the epoch), or at no time. The error says why it can't.
#[tauri::command]
fn set_wake(at: Option<i64>) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        return match at {
            Some(_) => Err("Waking from sleep is not built for macOS yet: keep the Mac awake for this plan".into()),
            None => Ok(()),
        };
    }
    radio::wake::set_alarm(radio::wake::ALARM, at).map_err(|e| format!("{e:#}"))
}

/// The command that lets Squelch set the wake alarm, ready to paste in a terminal.
#[tauri::command]
fn wake_setup_command() -> String {
    radio::wake::setup_command()
}

/// Keep the computer awake for this many seconds from now; 0 lets it go.
#[tauri::command]
fn hold_awake(secs: u32) {
    if let Err(e) = radio::wake::hold(secs) {
        eprintln!("hold awake: {e:#}");
    }
}

#[tauri::command]
fn settings() -> SettingsFile {
    load_settings()
}

#[tauri::command]
fn save_settings(settings: prefs::Settings) -> Result<(), String> {
    prefs::save_settings(&settings).map_err(|e| format!("{e:#}"))
}

/// What the app remembers for this machine, as the page wrote it; empty before the first save.
#[tauri::command]
fn read_state() -> String {
    prefs::state_path().and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_default()
}

#[tauri::command]
fn save_state(json: String) -> Result<(), String> {
    let path = prefs::state_path().ok_or("no state directory")?;
    prefs::write_file(&path, &json).map_err(|e| format!("{e:#}"))
}

/// A desktop notification, best effort: no `notify-send` (or `osascript` on macOS), no notice.
#[tauri::command]
fn notify(title: String, body: String) {
    let mut c = if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("osascript");
        c.args(["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", &title, &body]);
        c
    } else {
        let mut c = std::process::Command::new("notify-send");
        c.args(["--app-name=Squelch", "--urgency=normal", &title, &body]);
        c
    };
    let _ = c.spawn().map(|mut c| std::thread::spawn(move || c.wait()));
}

/// Repeaters near `location` (ZIP code, state or "lat, lon"), none without one; a state keeps its own.
/// Asking also brings Hearham's list up to date in the background; `watch_files` tells the page when it lands.
#[tauri::command]
async fn repeaters(location: String) -> Vec<Repeater> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(s) = radio::iss::parse_site(&location) else { return vec![] };
        radio::hearham::refresh();
        let list = Repeaters::shared();
        match radio::iss::place::state_id(&location) {
            Some(id) => nearby(in_state(&list, id), Some((s.lat, s.lon)), f64::INFINITY),
            None => nearby(list.iter(), Some((s.lat, s.lon)), NEARBY_KM),
        }
    })
    .await
    .unwrap_or_default()
}

/// Puts a RepeaterBook KML export the user chose into their repeaters file; how many repeaters it held.
#[tauri::command]
async fn add_repeaters(name: String, kml: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || radio::repeaters::add_file(&name, &kml)).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// What the repeater map draws: further out than the channel plan, and every repeater on a shared frequency.
#[tauri::command]
async fn repeaters_map(location: String) -> Vec<Repeater> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(s) = radio::iss::parse_site(&location) else { return vec![] };
        let list = Repeaters::shared();
        match radio::iss::place::state_id(&location) {
            Some(id) => within(in_state(&list, id), (s.lat, s.lon), f64::INFINITY),
            None => within(list.iter(), (s.lat, s.lon), MAP_KM),
        }
    })
    .await
    .unwrap_or_default()
}

/// FM stations near `location`, from the FCC's list bundled in the app; none without a location.
#[tauri::command]
fn airports_near(lat: f64, lon: f64) -> Vec<radio::airports::Airport> {
    radio::airports::near(lat, lon)
}

#[tauri::command]
fn airports_by_code(codes: Vec<String>) -> Vec<radio::airports::Airport> {
    radio::airports::by_code(&codes)
}

#[tauri::command]
fn fm_stations(location: String) -> Vec<radio::fm_list::FmStation> {
    let Some(s) = radio::iss::parse_site(&location) else { return vec![] };
    radio::fm_list::near(s.lat, s.lon, radio::iss::place::state_code(&location))
}

#[tauri::command]
fn am_stations(location: String) -> Vec<radio::am_list::AmStation> {
    let Some(s) = radio::iss::parse_site(&location) else { return vec![] };
    radio::am_list::near(s.lat, s.lon, radio::iss::place::state_code(&location))
}

#[tauri::command]
fn theme() -> BTreeMap<String, String> {
    radio::theme::load()
}

/// Start the engine. The page pulls its spectrum rows and status with `feed`.
#[tauri::command]
fn start(app: State<App>) {
    let mut slot = app.engine.lock().unwrap();
    let old = slot.take();
    let (rows, status) = (app.feed.clone(), app.feed.clone());
    // this runs on the window's thread: the old engine closing its files and the dongle opening are left to the radio's
    let engine = Engine::start_with(
        None,
        move || {
            drop(old); // first, so the dongle is free
            Engine::open_source()
        },
        move |row| {
            rows.push_row(feed::row_bytes(&row));
        },
        move |s: Status| {
            if let Ok(json) = serde_json::to_vec(&s) {
                status.set_status(json);
            }
        },
    );
    for cmd in app.settings.lock().unwrap().commands() {
        engine.send(cmd);
    }
    *slot = Some(engine);
}

/// How long `feed` waits for something new before answering empty.
const FEED_WAIT: Duration = Duration::from_millis(500);

/// What the engine produced since the last call, in the layout `Feed::take` describes; each row is an f64 centre (little endian) then one byte per bin.
/// It waits on a blocking thread, so a slow page simply calls less often. Base64, because Tauri's Linux IPC turns a raw
/// body into a JSON array of numbers, several times the size and slow to parse.
#[tauri::command]
async fn feed(app: State<'_, App>) -> Result<String, String> {
    let feed = app.feed.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || feed.take(FEED_WAIT)).await.map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

fn send(app: &State<App>, cmd: Command) {
    if let Some(e) = app.engine.lock().unwrap().as_ref() {
        e.send(cmd);
    }
}

#[tauri::command]
fn tune(app: State<App>, center_hz: f64, tuned_hz: f64) {
    send(&app, Command::Tune { center_hz, tuned_hz });
}

#[tauri::command]
fn set_mode(app: State<App>, mode: Mode) {
    send(&app, Command::SetMode(mode));
}

/// `tenths` of a dB, or null for automatic gain.
#[tauri::command]
fn set_gain(app: State<App>, tenths: Option<i32>) {
    let cmd = Command::SetGain(tenths.map(Gain::Tenths).unwrap_or(Gain::Auto));
    app.settings.lock().unwrap().gain = Some(cmd.clone());
    send(&app, cmd);
}

#[tauri::command]
fn set_volume(app: State<App>, volume: f32) {
    app.settings.lock().unwrap().volume = Some(Command::SetVolume(volume));
    send(&app, Command::SetVolume(volume));
}

#[tauri::command]
fn set_squelch(app: State<App>, db: Option<f32>) {
    app.settings.lock().unwrap().squelch = Some(Command::SetSquelch(db));
    send(&app, Command::SetSquelch(db));
}

/// Crystal correction, positive when the crystal runs fast.
#[tauri::command]
fn set_ppm(app: State<App>, ppm: i32) {
    app.settings.lock().unwrap().ppm = Some(Command::SetPpm(ppm));
    send(&app, Command::SetPpm(ppm));
}

#[tauri::command]
fn set_sondes(app: State<App>, on: bool) {
    send(&app, Command::SetSondes(on));
}

/// Read CW (Morse) in the tuned sideband audio.
#[tauri::command]
fn set_cw(app: State<App>, on: bool) {
    send(&app, Command::SetCw(on));
}

#[tauri::command]
fn set_ft8(app: State<App>, dials: Vec<radio::ft8::Dial>) {
    send(&app, Command::Ft8Dials(dials));
}

#[tauri::command]
fn set_acars(app: State<App>, on: bool) {
    send(&app, Command::SetAcars(on));
}

#[tauri::command]
fn set_meters(app: State<App>, on: bool) {
    send(&app, Command::SetMeters(on));
}

/// Decode APRS, hams' positions and weather, on 144.390 MHz.
#[tauri::command]
fn set_aprs(app: State<App>, on: bool) {
    send(&app, Command::SetAprs(on));
}

/// Decode AIS, ships, on both marine channels.
#[tauri::command]
fn set_ships(app: State<App>, on: bool) {
    send(&app, Command::SetShips(on));
}

/// Record both ship channels to a file beside the ship log, for testing the decoder at home.
#[tauri::command]
fn set_ships_tape(app: State<App>, on: bool) {
    send(&app, Command::SetShipsTape(on));
}

#[tauri::command]
fn set_adsb(app: State<App>, on: bool) {
    send(&app, Command::SetAdsb(on));
}

#[tauri::command]
fn set_air_turns(app: State<App>, planes_s: Option<f64>, messages_s: Option<f64>) {
    send(&app, Command::AirTurns(planes_s.zip(messages_s)));
}

/// Ranges of the band to check now and then, `[low Hz, high Hz]` each, or null to stop.
#[tauri::command]
fn set_band_look(app: State<App>, ranges: Option<Vec<(f64, f64)>>) {
    send(&app, Command::BandLook(ranges));
}

/// The listener's position, for decoding aircraft on the ground.
#[tauri::command]
fn set_site(app: State<App>, lat: Option<f64>, lon: Option<f64>) {
    send(&app, Command::SetSite(lat.zip(lon)));
}

#[derive(Serialize)]
struct Iss {
    /// The location text did not parse as a ZIP code, state or "lat, lon".
    bad_location: bool,
    /// The location is a whole state, so times are rougher.
    approximate: bool,
    site: Option<radio::iss::Site>,
    /// Unix seconds of the TLE epoch; null with no TLE yet.
    tle_epoch: Option<f64>,
    passes: Vec<radio::iss::Pass>,
}

/// Station passes over `location` (ZIP code, state or "lat, lon") for the next two days, from the cached TLE.
#[tauri::command]
fn iss(location: String) -> Iss {
    let site = radio::iss::parse_site(&location);
    let orbit = radio::iss::load_cached();
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs_f64();
    Iss {
        bad_location: site.is_none() && !location.trim().is_empty(),
        approximate: radio::iss::place::state(&location).is_some(),
        site,
        tle_epoch: orbit.as_ref().map(|o| o.epoch),
        passes: match (site, &orbit) {
            (Some(s), Some(o)) => o.passes(s, now, 48.0),
            _ => Vec::new(),
        },
    }
}

/// Number-station transmissions from yesterday through the next `numbers::DAYS` UTC days, the saved ones at once; `watch_files` tells the page when newer ones land.
#[tauri::command]
async fn number_stations() -> Vec<radio::numbers::Event> {
    tauri::async_runtime::spawn_blocking(radio::numbers::events).await.unwrap_or_default()
}

/// When that schedule was fetched, Unix seconds; null with none saved.
#[tauri::command]
fn numbers_fetched() -> Option<f64> {
    radio::numbers::fetched()
}

/// Whether Hearham's list is here: "saved", "getting" or "failed".
#[tauri::command]
fn repeater_list() -> &'static str {
    // asked while a screen has no list to show, so a failed download is tried again when it may be
    radio::hearham::refresh();
    radio::hearham::state()
}

/// The station's ground track from 45 min ago to 100 min ahead, every 30 s; empty with no TLE.
#[tauri::command]
fn iss_track() -> Vec<radio::iss::GroundPoint> {
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs_f64();
    radio::iss::load_cached().map(|o| o.track(now - 2700.0, now + 6000.0, 30.0)).unwrap_or_default()
}

/// Flights in the aircraft log from the last `days` days, newest first.
#[tauri::command]
async fn air_flights(days: u64) -> Vec<radio::airlog::Flight> {
    let since = radio::airlog::now_ms().saturating_sub(days * 86_400_000);
    tauri::async_runtime::spawn_blocking(move || radio::airlog::dir().map(|d| radio::airlog::flights(&d, since)).unwrap_or_default()).await.unwrap_or_default()
}

/// The ships heard each day of the ship log, newest day first.
#[tauri::command]
async fn ships_heard(days: u64) -> Vec<radio::shiplog::Day> {
    let since = radio::airlog::now_ms().saturating_sub(days * 86_400_000);
    tauri::async_runtime::spawn_blocking(move || radio::shiplog::dir().map(|d| radio::shiplog::heard(&d, since)).unwrap_or_default()).await.unwrap_or_default()
}

/// One flight's track from the aircraft log.
#[tauri::command]
async fn air_track(icao: String, from_ms: u64, to_ms: u64) -> Vec<radio::airlog::Point> {
    tauri::async_runtime::spawn_blocking(move || radio::airlog::dir().map(|d| radio::airlog::track(&d, &icao, from_ms, to_ms)).unwrap_or_default()).await.unwrap_or_default()
}

/// Every address's track since a time, to start the map's trails with.
#[tauri::command]
async fn air_tracks(since_ms: u64) -> std::collections::HashMap<String, Vec<radio::airlog::Point>> {
    tauri::async_runtime::spawn_blocking(move || radio::airlog::dir().map(|d| radio::airlog::tracks(&d, since_ms)).unwrap_or_default()).await.unwrap_or_default()
}

/// Where each ship under way was since a time, to start the map's wakes with.
#[tauri::command]
async fn ship_tracks(since_ms: u64) -> std::collections::HashMap<u32, Vec<radio::shiplog::Place>> {
    tauri::async_runtime::spawn_blocking(move || radio::shiplog::dir().map(|d| radio::shiplog::tracks(&d, since_ms)).unwrap_or_default()).await.unwrap_or_default()
}

/// A ship as it was when it last sent its position, from the log; null when that was before `since_ms`.
#[tauri::command]
async fn ship_last_placed(mmsi: u32, since_ms: u64) -> Option<radio::ais::Ship> {
    tauri::async_runtime::spawn_blocking(move || radio::shiplog::dir().and_then(|d| radio::shiplog::last_placed(&d, mmsi, since_ms))).await.ok().flatten()
}

/// The last `max` aircraft messages from the log, oldest first.
#[tauri::command]
async fn air_messages(days: u64, max: usize) -> Vec<radio::acars::Message> {
    let since = radio::airlog::now_ms().saturating_sub(days * 86_400_000);
    tauri::async_runtime::spawn_blocking(move || radio::airlog::dir().map(|d| radio::airlog::messages(&d, since, max)).unwrap_or_default()).await.unwrap_or_default()
}

/// What a public database knows about a plane, by address; an error says why there is no answer.
#[tauri::command]
async fn plane_info(icao: String) -> Result<Option<radio::planeinfo::PlaneInfo>, String> {
    looked_up(move || radio::planeinfo::lookup(&icao)).await
}

/// A free photo of an aircraft by its registration, with its author and licence; null without one or offline.
#[tauri::command]
async fn plane_photo(registration: String) -> Option<radio::planephoto::PlanePhoto> {
    tauri::async_runtime::spawn_blocking(move || radio::planephoto::lookup(&registration)).await.ok().flatten()
}

/// The airports a flight usually calls at, by callsign (CFG144); empty when not known.
#[tauri::command]
async fn usual_route(callsign: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || radio::planeinfo::usual_route(&callsign)).await.unwrap_or_default()
}

/// The types of these aircraft (B738) by address, from the list downloaded in Settings; empty without it.
#[tauri::command]
async fn plane_types(icaos: Vec<String>) -> std::collections::HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(move || radio::planetypes::types(&icaos)).await.unwrap_or_default()
}

/// How many aircraft the downloaded list has; 0 without one.
#[tauri::command]
fn plane_types_saved() -> usize {
    radio::planetypes::saved()
}

#[tauri::command]
async fn get_plane_types() -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(radio::planetypes::get).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn remove_plane_types() -> Result<(), String> {
    radio::planetypes::remove().map_err(|e| format!("{e:#}"))
}

/// The names of US ships by MMSI, from the FCC's licences; empty before the list could be fetched.
#[tauri::command]
async fn ship_names(mmsis: Vec<u32>) -> std::collections::HashMap<u32, String> {
    tauri::async_runtime::spawn_blocking(move || radio::shipinfo::names(&mmsis)).await.unwrap_or_default()
}

/// What Wikidata knows about a ship, by MMSI; an error says why there is no answer.
#[tauri::command]
async fn ship_info(mmsi: u32) -> Result<Option<radio::shipinfo::ShipInfo>, String> {
    looked_up(move || radio::shipinfo::lookup(mmsi)).await
}

/// The FCC licence record of a US amateur call sign; null for other calls, an error says why there is no answer.
#[tauri::command]
async fn call_info(call: String) -> Result<Option<radio::callinfo::CallInfo>, String> {
    looked_up(move || radio::callinfo::lookup(&call)).await
}

async fn looked_up<T: Send + 'static>(ask: impl FnOnce() -> Result<T, radio::net::Fail> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(ask).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

/// Opens a public web page in the user's browser, best effort.
#[tauri::command]
fn open_link(url: String) {
    if url.starts_with("https://") {
        let _ = std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(url).spawn();
    }
}

/// One elevation tile for the local map, as a data URL; null when it is neither cached nor downloadable.
#[tauri::command]
async fn terrain_tile(z: u8, x: u32, y: u32) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || radio::terrain::tile_url(z, x, y)).await.ok().flatten()
}

/// The newest rain radar over an area, degrees; null when it cannot be had.
#[tauri::command]
async fn rain(west: f64, south: f64, east: f64, north: f64) -> Option<radio::rain::Rain> {
    tauri::async_runtime::spawn_blocking(move || radio::rain::rain([west, south, east, north])).await.ok().and_then(|r| r.ok())
}

/// One harbour map tile for the Ships map, in base64; null when it is neither saved nor downloadable.
#[tauri::command]
async fn harbour_tile(z: u8, x: u32, y: u32) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || radio::harbour::tile_base64(z, x, y)).await.ok().flatten()
}

/// The harbour maps downloaded in Settings, as JSON; null when there are none.
#[tauri::command]
fn harbour_ports() -> Option<String> {
    radio::harbour::ports()
}

/// Downloads the harbour maps and returns them. A trip needs the ship names as well, so they come along.
#[tauri::command]
async fn get_harbour_ports() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        radio::shipinfo::ready_names();
        radio::harbour::get_ports()
    }).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// "Ready for offline" in Settings: what is on its way and what the last job saved.
#[tauri::command]
fn offline_state() -> radio::offline::State {
    radio::offline::state()
}

/// Starts fetching what a trip needs; `offline_state` follows it. `tiles`: the hills round the place, z x y.
#[tauri::command]
fn get_offline(place: String, tiles: Vec<(u8, u32, u32)>) {
    radio::offline::get(place, tiles);
}

#[tauri::command]
async fn remove_offline() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(radio::offline::remove).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn remove_harbour_ports() -> Result<(), String> {
    radio::harbour::remove_ports().map_err(|e| format!("{e:#}"))
}

/// The local map's shading saved earlier under `key`, as a data URL; null when there is none.
#[tauri::command]
fn ground(key: String) -> Option<String> {
    radio::terrain::ground(&key)
}

/// Saves the local map's shading (a PNG data URL) under `key`; best effort.
#[tauri::command]
fn save_ground(key: String, data_url: String) {
    if let Err(e) = radio::terrain::save_ground(&key, &data_url) {
        eprintln!("saving the map: {e:#}");
    }
}

/// HD Radio program to decode on the tuned FM station (0 = HD1), or null for off.
#[tauri::command]
fn set_hd(app: State<App>, program: Option<u32>) {
    send(&app, Command::SetHd(program));
}

/// P25: only `hold` plays (null: any talkgroup), and nothing in `skip` does.
#[tauri::command]
fn set_p25_picks(app: State<App>, hold: Option<u16>, skip: Vec<u16>) {
    send(&app, Command::P25Picks { hold, skip });
}

/// The Repeaters screen: watch these outputs at once, play the held one or whoever talks first; an empty list stops.
#[tauri::command]
fn set_repeater_scan(app: State<App>, channels: Vec<radio::repscan::RepeaterChannel>, hold: Option<f64>) {
    send(&app, Command::RepeaterScan { channels, hold });
}

/// Start or stop recording the audio; `recording` says what happened.
#[tauri::command]
fn record(app: State<App>, on: bool) {
    send(&app, Command::Record(on));
}

#[tauri::command]
fn recording() -> radio::record::Info {
    radio::record::info()
}

/// Every recording saved, newest first.
#[tauri::command]
async fn recordings() -> Vec<radio::playback::Recording> {
    tauri::async_runtime::spawn_blocking(|| radio::playback::list(&radio::record::dir())).await.unwrap_or_default()
}

#[tauri::command]
fn delete_recording(file: String) -> Result<(), String> {
    radio::playback::delete(&radio::record::dir(), &file).map_err(|e| format!("{e:#}"))
}

/// Play this recording from the start in place of the live sound; null stops and lets the live sound back.
#[tauri::command]
fn play_recording(app: State<App>, file: Option<String>) {
    send(&app, Command::Play(file.map(Into::into)));
}

#[tauri::command]
fn play_pause(app: State<App>, paused: bool) {
    send(&app, Command::PlayPause(paused));
}

#[tauri::command]
fn play_seek(app: State<App>, secs: f64) {
    send(&app, Command::PlaySeek(secs));
}

#[tauri::command]
fn set_playing(app: State<App>, playing: bool) {
    send(&app, Command::SetPlaying(playing));
}

fn mtime(p: Option<std::path::PathBuf>) -> Option<SystemTime> {
    std::fs::metadata(p?).ok()?.modified().ok()
}

/// Omarchy swaps the theme directory on a switch, and the files are hand edited: poll them and say when one changes.
/// Does not return.
fn watch_files(emit: impl Fn(&str, serde_json::Value)) {
    let json = |v: serde_json::Result<serde_json::Value>| v.unwrap_or_default();
    let mut theme = radio::theme::stamp();
    let mut bands = mtime(BandPlan::path());
    let mut reps = Repeaters::stamps();
    let mut numbers = radio::numbers::stamp();
    let mut sched = mtime(prefs::schedule_path());
    let mut sets = mtime(prefs::settings_path());
    loop {
        std::thread::sleep(Duration::from_secs(2));
        let t = radio::theme::stamp();
        if t != theme {
            theme = t;
            emit("theme", json(serde_json::to_value(radio::theme::load())));
        }
        let b = mtime(BandPlan::path());
        if b != bands {
            bands = b;
            emit("bands", json(serde_json::to_value(load_bands())));
        }
        let r = Repeaters::stamps();
        if r != reps {
            reps = r;
            emit("repeaters", serde_json::Value::Null);
        }
        let n = radio::numbers::stamp();
        if n != numbers {
            numbers = n;
            emit("numbers", serde_json::Value::Null);
        }
        let s = mtime(prefs::schedule_path());
        if s != sched {
            sched = s;
            emit("schedule", json(serde_json::to_value(load_schedule())));
        }
        let s = mtime(prefs::settings_path());
        if s != sets {
            sets = s;
            emit("settings", json(serde_json::to_value(load_settings())));
        }
    }
}

/// Space station elements: refresh when the cache is over REFRESH old, trying at most every RETRY
/// (CelesTrak blocks faster polling), or every minute while there is no network to reach it by. The old ones keep working. Does not return.
fn keep_orbit_fresh(fetched: impl Fn()) {
    const REFRESH: Duration = Duration::from_secs(12 * 3600);
    const RETRY: Duration = Duration::from_secs(2 * 3600);
    loop {
        let age = mtime(radio::iss::cache_path()).and_then(|t| t.elapsed().ok());
        if age.map_or(true, |a| a > REFRESH) {
            match radio::iss::fetch() {
                Ok(()) => fetched(),
                Err(radio::net::Fail::Away) => {
                    std::thread::sleep(radio::net::AGAIN);
                    continue;
                }
                Err(e) => eprintln!("space station elements: {e}"),
            }
        }
        std::thread::sleep(RETRY);
    }
}

/// The app's configuration and its built page. In one place: the macro embeds the page each time it is written.
fn context() -> tauri::Context {
    tauri::generate_context!()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--setup-wake") => {
            match radio::wake::setup() {
                Ok(()) => println!("Done: Squelch can wake this computer."),
                Err(e) => {
                    eprintln!("Squelch cannot wake this computer: {e:#}");
                    std::process::exit(1);
                }
            }
            return;
        }
        Some("serve") => {
            if let Err(e) = serve::main(&args[1..]) {
                eprintln!("{e:#}");
                std::process::exit(1);
            }
            return;
        }
        _ => {}
    }
    tauri::Builder::default()
        .manage(App::default())
        .manage(Arc::new(remote::Radios::default()))
        .manage(Arc::new(speaker::Speaker::default()))
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                watch_files(|name, payload| {
                    let _ = handle.emit(name, payload);
                })
            });
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                keep_orbit_fresh(|| {
                    let _ = handle.emit("iss", ());
                })
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![add_repeaters, rain, plane_types, plane_types_saved, get_plane_types, remove_plane_types, ship_names, ship_info, set_site, air_flights, air_track, air_tracks, ship_tracks, ship_last_placed, air_messages, setup, bands, save_bookmark, delete_bookmark, schedule, save_schedule, set_wake, wake_setup_command, hold_awake, settings, save_settings, read_state, save_state, notify, repeaters, repeaters_map, fm_stations, am_stations, airports_near, airports_by_code, plane_info, plane_photo, usual_route, call_info, open_link, theme, start, feed, tune, set_mode, set_gain, set_volume, set_playing, record, recording, recordings, delete_recording, play_recording, play_pause, play_seek, set_squelch, set_ppm, set_sondes, set_ft8, set_cw, set_acars, set_meters, set_ships, set_aprs, set_ships_tape, ships_heard, set_adsb, set_air_turns, set_band_look, set_hd, set_p25_picks, set_repeater_scan, iss, iss_track, number_stations, numbers_fetched, repeater_list, terrain_tile, harbour_tile, harbour_ports, get_harbour_ports, remove_harbour_ports, offline_state, get_offline, remove_offline, ground, save_ground, remote::radio_now, remote::radio_older, remote::radios, remote::radio_at, remote::pair_radio, remote::pick_radio, remote::forget_radio, remote::radio_ask, speaker::radio_listen, speaker::radio_volume, speaker::radio_play, speaker::radio_play_pause, speaker::radio_play_seek, speaker::radio_sound, remote::keep_recording])
        .run(context())
        .expect("error while running the receiver");
}
