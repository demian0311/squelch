# Demo mode

- `crates/radio/src/demo.rs`: made-up data for every screen while the simulated receiver stands in for a dongle (issue "Demo mode: every screen shows made-up data when no dongle is connected (dev build only)" (#153)).
- Compiled only with the `demo` cargo feature (`squelch/demo` turns on `radio/demo`). `run.sh` passes it; `pnpm tauri build` and `scripts/release-macos.sh` do not, so no shipped build has it.
- `run.sh` rebuilds only when a source is newer than the binary: after a `pnpm tauri build`, touch a source before `./run.sh sim`, or the demo is missing.
- Starts: `./run.sh sim` always; `./run.sh dev` by itself when no dongle opens (`DEMO_BY_ITSELF`: the feature and a debug build). A release build with no dongle still shows "No dongle" and looks for one.
- A self-started demo tries for a dongle each `DONGLE_LOOK`, or each `DONGLE_HELD` while one is plugged in but held. `run` returns the dongle, `start_with` starts afresh with it, and the page loads again so nothing made up stays.
- `Demo::fill` writes over the `Status` just before it is sent, only for decoders that are on (`Some`). A new decoder's screen needs its own part there.
- Everything is worked out from the clock, so a value asked for twice is the same. New data must keep ids, times and words fixed per item, or the page lists it twice.
- Decoded from simulated radio signals, not from `demo.rs`: meters, APRS and the balloon (its position is written over so it moves).
- P25, DMR and repeater scan receivers do not run in the demo (`demo_on` in `engine.rs`), so those screens are silent, and nothing on the waterfall matches the planes, FT8, Morse or repeater calls.
- Place: downtown San Diego (`PLACE`), sent as `Status.place`, which also makes the top bar's chip "Demo · San Diego" (without the feature it says "Simulated receiver"). The page uses it for `location` and leaves `savedLocation` alone; Settings shows the saved one, "I'm here" is off.
- `store.pretend()` stops writes to `state.json` from the first demo status until the page loads again. `settings.toml` is still written when a setting is changed by hand.
- Nobody real: addresses from ICAO's temporary block (`FIRST_ADDRESS`), call signs ending in a Q code, made-up talkgroups and radio ids. Repeaters and FM stations come from the real public lists for San Diego. Airline flight numbers are invented but may exist, so a route look-up can answer.
- Test both ways: `cargo test -p radio --release` and the same with `--features demo`. The P25 scan test is ignored in the second.
- Seen 2026-12-29 through `squelch serve` with `SQUELCH_SIM=1` in headless Chromium, dark, 1280x800, scratch HOME with location 80023: FM, Airplanes, Marine, EMS, 20 m FT8 and Morse, 2 m and 70 cm repeaters, meters, Near you, Settings. No `state.json` was written, `settings.toml` unchanged.
- Seen the same day: a debug build with no `SQUELCH_SIM`, the dongle held by the owner's app, showed the demo by itself.
- Seen the same day in light theme: Airplanes with its Messages tab, the APRS map.
- Not seen: a dongle plugged in while the demo runs, the app window, the balloon.
