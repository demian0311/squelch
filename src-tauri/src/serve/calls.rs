//! The page's calls, by name. Only what is listed here can be asked for: the rest of the app's commands act on the
//! computer in front of the listener (links, notifications, volume), and this one is somewhere else.

use super::control::{Radio, Want};
use radio::demod::Mode;
use radio::device::Gain;
use radio::engine::Command;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::sync::{Mutex, OnceLock};
use tauri::async_runtime::block_on;

/// What pages tell each other beyond the radio's own settings.
const SHARED: [&str; 5] = ["band", "view", "airListen", "repHold", "hd"];
const MAX_SHARED: usize = 4096;

static STATE: Mutex<()> = Mutex::new(());

fn read_state() -> Map<String, Value> {
    serde_json::from_str(&crate::read_state()).unwrap_or_default()
}

/// One value of this computer's `state.json`.
pub fn state_value(key: &str) -> Option<Value> {
    read_state().remove(key)
}

/// Takes the changed keys only, so two pages never write over each other's; `null` removes one.
fn merge_state(into: &mut Map<String, Value>, changes: Map<String, Value>) {
    for (k, v) in changes {
        if v.is_null() {
            into.remove(&k);
        } else {
            into.insert(k, v);
        }
    }
}

fn save_state(changes: Map<String, Value>) -> Result<(), String> {
    let _one = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let text = crate::read_state();
    // a file that does not parse is not ours to replace
    let mut all: Map<String, Value> = if text.trim().is_empty() { Map::new() } else { serde_json::from_str(&text).map_err(|e| format!("state.json: {e}"))? };
    merge_state(&mut all, changes);
    crate::save_state(Value::Object(all).to_string())
}

fn get<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{name}: {e}"))
}

fn out(v: impl Serialize) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// Every call this version answers, read from `dispatch` below so that a new one is never left out. The app compares a
/// radio's list with its own to tell that the radio is older (`remote.rs`).
pub fn names() -> &'static [&'static str] {
    static NAMES: OnceLock<Vec<&'static str>> = OnceLock::new();
    NAMES.get_or_init(|| {
        let source = include_str!("calls.rs");
        let arms = source.split_once("Ok(Some(match name {\n").map_or("", |(_, rest)| rest);
        let arms = arms.split_once("_ => return Ok(None)").map_or("", |(arms, _)| arms);
        arms.lines().filter_map(|l| l.trim_start().strip_prefix('"')?.split_once("\" =>").map(|(name, _)| name)).collect()
    })
}

/// `None` when there is no such call.
pub fn call(radio: &Radio, viewer: &str, by: &str, name: &str, args: &Value) -> Option<Result<Value, String>> {
    Some(dispatch(radio, viewer, by, name, args).transpose()?.and_then(|v| v))
}

fn dispatch(radio: &Radio, viewer: &str, by: &str, name: &str, a: &Value) -> Result<Option<Result<Value, String>>, String> {
    let want = |w: Want, c: Command| {
        radio.want(viewer, w, c);
        out(())
    };
    let keep = |what: &'static str, c: Command, v: Value| {
        radio.keep(viewer, what, c, v);
        out(())
    };
    Ok(Some(match name {
        // the radio
        "tune" => {
            radio.tune(viewer, by, get(a, "centerHz")?, get(a, "tunedHz")?);
            out(())
        }
        "set_mode" => {
            radio.set_mode(viewer, get::<Mode>(a, "mode")?);
            out(())
        }
        "set_gain" => {
            let t: Option<i32> = get(a, "tenths")?;
            keep("gain", Command::SetGain(t.map_or(Gain::Auto, Gain::Tenths)), json!(t))
        }
        "set_squelch" => {
            let db: Option<f32> = get(a, "db")?;
            keep("squelch", Command::SetSquelch(db), a["db"].clone())
        }
        "set_ppm" => {
            let ppm: i32 = get(a, "ppm")?;
            keep("ppm", Command::SetPpm(ppm), json!(ppm))
        }
        "set_site" => {
            let (lat, lon): (Option<f64>, Option<f64>) = (get(a, "lat")?, get(a, "lon")?);
            keep("site", Command::SetSite(lat.zip(lon)), Value::Null)
        }
        "set_p25_picks" => {
            let (hold, skip): (Option<u16>, Vec<u16>) = (get(a, "hold")?, get(a, "skip")?);
            keep("picks", Command::P25Picks { hold, skip }, a.clone())
        }
        "set_sondes" => want(Want::Sondes, Command::SetSondes(get(a, "on")?)),
        "set_acars" => want(Want::Acars, Command::SetAcars(get(a, "on")?)),
        "set_meters" => want(Want::Meters, Command::SetMeters(get(a, "on")?)),
        "set_ships" => want(Want::Ships, Command::SetShips(get(a, "on")?)),
        "set_aprs" => want(Want::Aprs, Command::SetAprs(get(a, "on")?)),
        "set_adsb" => want(Want::Adsb, Command::SetAdsb(get(a, "on")?)),
        "set_cw" => want(Want::Cw, Command::SetCw(get(a, "on")?)),
        "set_ft8" => want(Want::Ft8, Command::Ft8Dials(get(a, "dials")?)),
        "set_hd" => want(Want::Hd, Command::SetHd(get(a, "program")?)),
        "set_band_look" => want(Want::Look, Command::BandLook(get(a, "ranges")?)),
        "set_air_turns" => {
            let (p, m): (Option<f64>, Option<f64>) = (get(a, "planesS")?, get(a, "messagesS")?);
            want(Want::Turns, Command::AirTurns(p.zip(m)))
        }
        "set_repeater_scan" => want(Want::Scan, Command::RepeaterScan { channels: get(a, "channels")?, hold: get(a, "hold")? }),
        "record" => {
            radio.record(get(a, "on")?);
            out(())
        }
        "set_ships_tape" => {
            radio.ships_tape(get(a, "on")?);
            out(())
        }

        // between pages
        "shared" => Ok(radio.shared()),
        "share" => {
            let key: String = get(a, "key")?;
            if !SHARED.contains(&key.as_str()) || a["value"].to_string().len() > MAX_SHARED {
                return Err("not shared".into());
            }
            radio.share(viewer, &key, a["value"].clone());
            out(())
        }
        "plan_stay" => {
            radio.plan_stay();
            out(())
        }
        "plan_end" => {
            radio.plan_end();
            out(())
        }

        // the radio's computer: its files, and what it has heard
        "setup" => out(crate::setup()),
        "bands" => out(crate::load_bands()),
        "save_bookmark" => crate::save_bookmark(get(a, "band")?, get(a, "bookmark")?).and_then(out),
        "delete_bookmark" => crate::delete_bookmark(get(a, "band")?, get(a, "mhz")?).and_then(out),
        "schedule" => out(crate::load_schedule()),
        "save_schedule" => crate::save_schedule(get(a, "slots")?).and_then(|f| {
            radio.set_slots(f.slots.clone());
            out(f)
        }),
        "set_wake" => radio.wake_error().map_or(Ok(Value::Null), Err),
        "wake_setup_command" => out(crate::wake_setup_command()),
        "settings" => out(crate::load_settings()),
        "save_settings" => crate::save_settings(get(a, "settings")?).and_then(out),
        "read_state" => Ok(Value::Object(read_state())),
        "save_state" => save_state(get(a, "changes")?).and_then(out),
        "recording" => out(crate::recording()),
        "recordings" => out(radio::playback::list(&radio::record::dir())),
        "delete_recording" => crate::delete_recording(get(a, "file")?).and_then(out),
        "repeaters" => out(block_on(crate::repeaters(get(a, "location")?))),
        "add_repeaters" => block_on(crate::add_repeaters(get(a, "name")?, get(a, "kml")?)).and_then(out),
        "repeaters_map" => out(block_on(crate::repeaters_map(get(a, "location")?))),
        "fm_stations" => out(crate::fm_stations(get(a, "location")?)),
        "am_stations" => out(crate::am_stations(get(a, "location")?)),
        "airports_near" => out(crate::airports_near(get(a, "lat")?, get(a, "lon")?)),
        "airports_by_code" => out(crate::airports_by_code(get(a, "codes")?)),
        "iss" => out(crate::iss(get(a, "location")?)),
        "iss_track" => out(crate::iss_track()),
        "numbers_fetched" => out(crate::numbers_fetched()),
        "repeater_list" => out(crate::repeater_list()),
        "number_stations" => out(block_on(crate::number_stations())),
        "ships_heard" => out(block_on(crate::ships_heard(get(a, "days")?))),
        "air_flights" => out(block_on(crate::air_flights(get(a, "days")?))),
        "air_track" => out(block_on(crate::air_track(get(a, "icao")?, get(a, "fromMs")?, get(a, "toMs")?))),
        "air_tracks" => out(block_on(crate::air_tracks(get(a, "sinceMs")?))),
        "ship_tracks" => out(block_on(crate::ship_tracks(get(a, "sinceMs")?))),
        "ship_last_placed" => out(block_on(crate::ship_last_placed(get(a, "mmsi")?, get(a, "sinceMs")?))),
        "air_messages" => out(block_on(crate::air_messages(get(a, "days")?, get(a, "max")?))),
        "plane_info" => block_on(crate::plane_info(get(a, "icao")?)).and_then(out),
        "plane_photo" => out(block_on(crate::plane_photo(get(a, "registration")?))),
        "usual_route" => out(block_on(crate::usual_route(get(a, "callsign")?))),
        "plane_types" => out(block_on(crate::plane_types(get(a, "icaos")?))),
        "plane_types_saved" => out(crate::plane_types_saved()),
        "get_plane_types" => block_on(crate::get_plane_types()).and_then(out),
        "remove_plane_types" => crate::remove_plane_types().and_then(out),
        "ship_names" => out(block_on(crate::ship_names(get(a, "mmsis")?))),
        "ship_info" => block_on(crate::ship_info(get(a, "mmsi")?)).and_then(out),
        "call_info" => block_on(crate::call_info(get(a, "call")?)).and_then(out),
        "terrain_tile" => out(block_on(crate::terrain_tile(get(a, "z")?, get(a, "x")?, get(a, "y")?))),
        "rain" => out(block_on(crate::rain(get(a, "west")?, get(a, "south")?, get(a, "east")?, get(a, "north")?))),
        "harbour_tile" => out(block_on(crate::harbour_tile(get(a, "z")?, get(a, "x")?, get(a, "y")?))),
        "harbour_ports" => out(crate::harbour_ports()),
        "get_harbour_ports" => block_on(crate::get_harbour_ports()).and_then(out),
        "remove_harbour_ports" => crate::remove_harbour_ports().and_then(out),
        "offline_state" => out(crate::offline_state()),
        "get_offline" => {
            crate::get_offline(get(a, "place")?, get(a, "tiles")?);
            out(())
        }
        "remove_offline" => block_on(crate::remove_offline()).and_then(out),
        "ground" => out(crate::ground(get(a, "key")?)),
        "save_ground" => {
            crate::save_ground(get(a, "key")?, get(a, "dataUrl")?);
            out(())
        }
        _ => return Ok(None),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_every_call_it_answers() {
        let names = names();
        for n in ["tune", "set_ft8", "share", "setup", "save_ground"] {
            assert!(names.contains(&n), "{n}");
        }
        let arms = include_str!("calls.rs").lines().filter(|l| l.starts_with("        \"") && l.contains("=>")).count();
        assert_eq!(names.len(), arms);
        assert!(names.iter().all(|n| n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')), "{names:?}");
    }

    #[test]
    fn two_pages_saving_different_things_keep_both() {
        let mut all = json!({ "a": 1, "b": 2 }).as_object().unwrap().clone();
        merge_state(&mut all, json!({ "b": 3 }).as_object().unwrap().clone());
        merge_state(&mut all, json!({ "c": 4, "a": null }).as_object().unwrap().clone());
        assert_eq!(Value::Object(all), json!({ "b": 3, "c": 4 }));
    }
}
