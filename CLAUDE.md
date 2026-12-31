# Squelch

RTL-SDR receiver for Omarchy (Hyprland) and macOS. Tauri 2 shell + Rust engine + Svelte 5 UI.

**This file holds rules and a map. Detail lives in `docs/agents/<topic>.md`: read the topic file before changing that area.** New detail (how a part works, what was measured or seen, why) goes in the topic file, never here. Write one fact per line there, under about 300 characters, so a search returns only what it needs. Add a line here only for a rule that applies across areas or a new topic file.

## Map
- `crates/radio/` — engine, no UI deps. `device.rs` (librtlsdr FFI + `SimSource`), `dsp.rs`, `demod.rs`, `spectrum.rs`, `detect.rs`, `bands.rs` + `default_bands.toml`, `audio.rs`, `engine.rs` (receive thread, `Command`/`Row`/`Status`).
- `src-tauri/` — Tauri commands, `feed.rs` (rows and status to the page), `serve/`, `remote.rs`, `speaker.rs`.
- `ui/` — Vite root. `lib/` is pure logic with tests beside it, `components/` the Svelte parts, `App.svelte` ties them together.

| Working on | Read in `docs/agents/` |
|---|---|
| Airplanes screen, ADS-B, ACARS, flights log (`adsb/`, `acars/`, `airlog.rs`, `planetypes.rs`, `lib/planeart.ts`, `lib/plume.ts`, `lib/shadow.ts`, `lib/moon.ts`, `lib/landheight.ts`) | `aircraft.md` |
| Weather balloons (`sonde/`) | `sondes.md` |
| FM stations, RDS, HD Radio (`rds/`, `hd/`, `fm_list.rs`) | `fm.md` |
| AM, Shortwave, HF direct sampling, number stations (`am_list.rs`, `numbers.rs`) | `am-hf.md` |
| FT8 and Morse (`ft8/`, `cw.rs`, vendored `ft8_lib/`, `ggmorse/`) | `ft8-cw.md` |
| EMS: P25 trunking and the sweep (`p25/`, `look.rs`) | `ems.md` |
| DMR and NXDN (`dmr/`, `nxdn/`) | `dmr-nxdn.md` |
| Repeaters screen, map and list (`repscan.rs`, `repeaters.rs`) | `repeaters.md` |
| Meters screen, gas, water and power meters at 915 MHz (`meters.rs`, `lib/meters.ts`) | `meters.md` |
| Ships tab on Marine, AIS, the ship log and the harbour map (`ais/`, `shiplog.rs`, `harbour.rs`, `lib/ships.ts`, `lib/wake.ts`, `lib/foam.ts`, `lib/shipart.ts`, `lib/harbour.ts`, `lib/places.ts`, `lib/going.ts`), sea floor and named lines (`lib/seafloor.ts`, `lib/namedlines.ts`) | `ships.md` |
| APRS map on 2 m, ham stations that send their position (`aprs/`, `lib/aprs.ts`, `AprsMap.svelte`) | `aprs.md` |
| Anything downloaded: time limits, saved answers, no internet (`net.rs`, `lib/again.ts`) | `network.md` |
| Rain radar on the maps (`rain.rs`, `lib/rain.ts`, `MapRain.svelte`) | `weather.md` |
| Space station passes (`iss/`) | `iss.md` |
| Recording and playback (`record.rs`, `playback.rs`) | `recordings.md` |
| Names, bookmarks, schedule, wake from sleep | `bookmarks.md` |
| Config and state files, user bands file (`prefs.rs`, `store.ts`) | `prefs.md` |
| `squelch serve`, another computer's radio, its sound | `remote.md` |
| Rail, top bar tabs, views, Settings | `navigation.md` |
| Near you, the home screen, and its look round (`HomeScreen.svelte`, `lib/home.ts`) | `home.md` |
| UI vocabulary, channel boards, panels, map splits, mini waterfall | `ui.md` |
| Guides and the band plan ruler | `guides.md` |
| DSP, spectrum, waterfall, noise floor, tuning | `signal-path.md` |
| CPU cost, animation, WebKitGTK, audio underruns, rows over the wire | `performance.md` |
| The dongle, its crystal, eagle's hardware | `dongle.md` |
| Probes, benches, offline decoders | `probes.md` |
| Demo mode: made-up data for every screen with no dongle (`demo.rs`) | `demo.md` |
| Driving or screenshotting the running app | `checking.md` |
| macOS port and release | `macos.md` |
| Issue board ids | `tracker.md` |

## Commands
- Run (`./run.sh --help` lists these; keep it in step): `./run.sh` (release build; refuses while gqrx/SDR++ runs), `./run.sh demo` or `sim` (simulated receiver, demo data on every screen), `./run.sh dev [sim]` (hot reload, the demo by itself with no dongle, several times the CPU: judge no cost by it), `./run.sh [sim] serve [--port N]`.
- Engine tests: `cargo test -p radio --release`, and again with `--features demo`. UI tests and types: `pnpm test`, `pnpm check`.
- Release binary: `pnpm build && touch src-tauri/build.rs && cargo build --release -p squelch --features tauri/custom-protocol`. A plain `cargo build --release` loads the dev URL and shows a blank window.
- A test that misses a newly added globbed file: `rm -rf node_modules/.vitest-cache`.
- `cargo build` while `pnpm tauri dev` rebuilds corrupts the link: stop dev, `cargo clean -p squelch`, rebuild.

## Rules
Working safely:
- Only one program can hold the dongle. For checks, run a second instance with `SQUELCH_SIM=1`; on macOS also give it its own `HOME`, so it never writes the owner's `state.json`.
- Never send `osascript` keystrokes or posted mouse clicks while the owner is at the machine. They land in whatever window is in front.
- Kill only a PID you started. Never `pkill` vite.
- Every download goes through `net.rs`; a saved answer shows at once and a newer one is fetched behind it (`network.md`).
- Never commit RepeaterBook data (`~/.config/squelch/repeaters.toml`) or bundle Priyom's schedule: fetched or imported at run time only.
- A decoder that gets a screen also gets made-up data in `demo.rs`. Demo code stays behind the `demo` feature: no shipped build has it.
- Record what was seen on the real dongle, in the simulator, or only in tests, with the date.

Page cost (why: `performance.md`):
- No endless animation, not even `opacity`; show a state with a steady style. The one exception is the Repeaters map's on-air circles. One-shot transitions only on `transform`/`opacity` of HTML elements (one exception: the maps' hills fade between zoom levels), and no `animate:flip` on a list rebuilt per status.
- Data replaced whole is `$state.raw`. A number read from a per-status object goes in its own `$derived`. Nothing per status searches a list per row.
- A keyed `{#each}` over data from the radio, a file or the network needs a key that cannot repeat: a duplicate throws and the page stops updating.
- Never push rows over a Tauri `Channel`; the page pulls them with `feed`.
- Judge engine cost by the offline benches, never by a live "% of a core".

Data and state:
- Nothing goes in browser storage. The user's files (`~/.config/squelch/*.toml`) are edited with `toml_edit` so comments stay, and a file that does not parse is never overwritten. Machine memory is `state.json`.
- Named (known to the app) and bookmarked (saved by the user) are the only two ideas for a frequency.
- `crates/radio/src/cushion.rs` and `ui/src/lib/cushion.ts` are twins: change both.
- Recheck `hd/ffi.rs` against `include/nrsc5.h` if nrsc5 is upgraded.
- OS splits are `cfg!(target_os = "macos")`.

UI:
- Shape tokens from `app.css`, no raw px radius. Colours by role (`--ground`, `--panel`, `--raise`, `--well`, `--on`; `ui.md`), never a hex; check a change in light and dark. `.sect` for section headings, sentence case, no all-caps. A state is a glyph plus a few words.
- No screen opens by itself. No first-run hint or tour. Nothing clickable under the waterfall, nothing printed over it.
- A printed distance, speed, altitude or temperature goes through `lib/units.svelte.ts`, never a unit typed into a string (`ui.md`, Units).
- Every source named in a guide is a link.

Tracker: issues on `demian0311/squelch`, state in the **Status** field of user project 1. Add a new issue to the project and set its Status. "Add to the backlog" means a new issue in Triage; there is no backlog file. Set Done by hand when closing; no workflow does it.
