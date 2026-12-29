//! "Ready for offline" in Settings: everything a trip without a network needs, fetched in one job that goes on when the
//! page closes. What it holds and why: `docs/agents/network.md`.
use crate::net::Fail;
use crate::terrain::{self, write_atomic};
use crate::{harbour, hearham, iss, numbers, planetypes, shipinfo};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

/// The page sends the tiles, about 850 for Denver, and stops at `MOST` in `lib/offline.ts`, which this must not be under.
pub const MOST_TILES: usize = 1500;
const AT_ONCE: usize = 6;
const TRIES: usize = 3;

/// The last job, kept as `offline.json` in the state folder.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    /// Unix seconds
    pub at: f64,
    /// the location as the user wrote it; empty without one, and then there are no hills
    pub place: String,
    /// the parts that did not come
    pub missing: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct State {
    /// the parts still on their way; empty when no job runs
    pub getting: Vec<&'static str>,
    pub tiles: usize,
    pub tiles_done: usize,
    pub saved: Option<Saved>,
}

static GETTING: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());
static TILES: AtomicUsize = AtomicUsize::new(0);
static DONE: AtomicUsize = AtomicUsize::new(0);

fn path() -> Option<PathBuf> {
    Some(harbour::state_dir()?.join("offline.json"))
}

fn getting() -> std::sync::MutexGuard<'static, Vec<&'static str>> {
    GETTING.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn state() -> State {
    State {
        getting: getting().clone(),
        tiles: TILES.load(Ordering::Relaxed),
        tiles_done: DONE.load(Ordering::Relaxed),
        saved: path().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()),
    }
}

/// Saved less than a day ago, as by a job that lost its network halfway.
fn fresh(path: Option<PathBuf>) -> bool {
    path.is_some_and(|p| terrain::younger(&p, Duration::from_secs(24 * 3600)))
}

type Part = (&'static str, Box<dyn FnOnce() -> Result<()> + Send>);

/// Starts the job; nothing happens while one runs. What an earlier one saved is not fetched again.
pub fn get(place: String, mut tiles: Vec<(u8, u32, u32)>) {
    tiles.truncate(MOST_TILES);
    let mut parts: Vec<Part> = vec![
        ("ports", Box::new(|| if fresh(harbour::ports_path()) { Ok(()) } else { harbour::get_ports().map(drop) })),
        ("ship names", Box::new(|| shipinfo::ready_names().then_some(()).context("no ship names"))),
        ("aircraft", Box::new(|| if fresh(planetypes::path()) { Ok(()) } else { planetypes::get().map(drop) })),
        ("repeaters", Box::new(|| Ok(hearham::bring()?))),
        ("space station", Box::new(|| Ok(iss::bring()?))),
        ("number stations", Box::new(|| Ok(numbers::bring()?))),
    ];
    {
        let mut getting = getting();
        if !getting.is_empty() {
            return;
        }
        TILES.store(tiles.len(), Ordering::Relaxed);
        DONE.store(0, Ordering::Relaxed);
        if !tiles.is_empty() {
            parts.insert(0, ("hills", Box::new(move || hills(&tiles))));
        }
        *getting = parts.iter().map(|(name, _)| *name).collect();
    }
    std::thread::spawn(move || {
        let names: Vec<_> = parts.iter().map(|(name, _)| *name).collect();
        let jobs: Vec<_> = parts
            .into_iter()
            .map(|(name, job)| {
                std::thread::spawn(move || {
                    let got = job();
                    if let Err(e) = &got {
                        eprintln!("ready for offline, {name}: {e:#}");
                    }
                    // the last one stays listed until the result is saved, or the page would read the old one
                    let mut left = getting();
                    if left.len() > 1 {
                        left.retain(|n| *n != name);
                    }
                    got.is_ok()
                })
            })
            .collect();
        let missing = jobs.into_iter().zip(names).filter_map(|(j, name)| (!j.join().unwrap_or(false)).then(|| name.to_string())).collect();
        let at = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs_f64();
        if let Err(e) = save(&Saved { at, place, missing }) {
            eprintln!("ready for offline: {e:#}");
        }
        getting().clear();
    });
}

fn save(s: &Saved) -> Result<()> {
    write_atomic(&path().context("no state directory")?, &serde_json::to_vec(s)?)
}

/// Each tile gets `TRIES`; one that still fails ends it, and the next job goes on from there.
fn hills(tiles: &[(u8, u32, u32)]) -> Result<()> {
    let next = AtomicUsize::new(0);
    let stop = AtomicBool::new(false);
    std::thread::scope(|s| {
        let all: Vec<_> = (0..AT_ONCE)
            .map(|_| {
                s.spawn(|| -> Result<()> {
                    while let Some(&(z, x, y)) = tiles.get(next.fetch_add(1, Ordering::Relaxed)).filter(|_| !stop.load(Ordering::Relaxed)) {
                        let mut got = terrain::pin(z, x, y);
                        for _ in 1..TRIES {
                            if got.is_err() && !stop.load(Ordering::Relaxed) {
                                got = terrain::pin(z, x, y);
                            }
                        }
                        if got.is_err() {
                            stop.store(true, Ordering::Relaxed);
                        }
                        got?;
                        DONE.fetch_add(1, Ordering::Relaxed);
                    }
                    Ok(())
                })
            })
            .collect();
        all.into_iter().try_for_each(|t| t.join().unwrap_or_else(|_| Err(Fail::Refused.into())))
    })?;
    // those of an earlier place
    terrain::unpin_others(tiles);
    Ok(())
}

/// Removes what only this job saves. Repeaters, orbits, schedules and ship names are the app's own and stay.
pub fn remove() -> Result<()> {
    if !getting().is_empty() {
        bail!("still downloading");
    }
    harbour::remove_ports()?;
    planetypes::remove()?;
    terrain::unpin_others(&[]);
    match std::fs::remove_file(path().context("no state directory")?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}
