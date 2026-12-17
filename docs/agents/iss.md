# Space station passes

- `crates/radio/src/iss/` — space station passes, offline.
  - `mod.rs`: SGP4 (`sgp4` crate) on the TLE cached at `~/.cache/squelch/iss.tle`, TEME→ECEF by IAU sidereal time, pass search (30 s steps, 1 s bisection).
  - `fetch` uses `curl` against CelesTrak; the shell refreshes when the cache is >12 h old, trying at most every 2 h (CelesTrak blocks faster polling).
  - `place.rs`: US ZIP centroids (`zips.txt`, Census 2020 ZCTA, 0.1°) and state centres (`states.txt`, area-weighted county points).
  - UI (`lib/iss.ts`) widens passes by `slack` as the TLE ages, warns past 3 days, puts a dot on the rail's `iss` band while it may be overhead, and draws `IssMap.svelte` (d3-geo + world-atlas land-110m, offline) in the Space station panel from the `iss_track` command — whole world unless a pass is under way and the channel reads ≥ `RECEPTION_DB`;
  - location lives in `settings.toml`, set in the Settings drawer, and also picks nearby repeaters.
  - Each pass says how well it will be heard from how high it climbs (`Pass.max_elevation`; higher is nearer, so louder and longer): `passColour` fades through `QUALITY_STOPS` (red, orange 10°, yellow 25°, green 45°+) on the degrees;
  - a card is the start time with the end time quiet, and the degrees, nothing else, so every pass of the two days fits without scrolling (`.passes`, owner's call 2026-11-05);
  - the tooltip holds the why, the minutes and compass words from `Pass.rise_az` / `set_az` (`Orbit::look`); `passWord` is unused in the page.
  - Each card ends in a record pill (`lib/passbook.ts`): a click books a one-off `record` slot in `schedule.toml` named `PASS_NAME` on `VOICE_MHZ` NFM, `go_back`, from `MARGIN_SECS` + `slack` before the rise to as much after the set on whole minutes (the foot note says how many minutes early and late), marked `pass` = the predicted rise so `followPasses` (an effect on the passes) moves or widens it when fresh orbit data moves the pass or the slack grows past `DRIFT_SECS`, never one already running;
  - a booking matches the pass whose rise is nearest within `MATCH_SECS`;
  - a second click cancels, and while it records the pill reads Recording with a halo and a click ends the plan too.
  - The slot also sits at the foot of Bookmarks; the wake alarm and awake hold are the schedule's own.
  - Built 2026-11-06 (issue "Space station passes: book a recording from the pass card, wake the computer for it" (#37), mockup https://claude.ai/artifact/Jm9e1sr3S8yrcwRNoxeTJw).
  - Hovering or focusing a pass (`issHover`) zooms the map onto the listener and draws the pass's own `track` (`TRACK_MARGIN_SECS` either side), the station at its peak with the ground that hears it, rise and set times and a caption; the live track dims.
  - Seen in the release build on the simulator 2026-11-05 (issue "Space station passes: show how good each one will be" (#29)).
