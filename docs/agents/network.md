# Network: downloads, saved answers, no internet

- Issue "Graceful degradation: saved answers wait behind a dead network" (#145). Owner picked option 1, 2026-12-28; mockup https://claude.ai/artifact/NR7ACbJuFt49UUy9NNcpXn.
- The receiver never needs the network. Lists for FM, AM, airports, ZIP codes, coasts and fonts are in the app.

## Rules for a source
- Every download goes through `crates/radio/src/net.rs`. Never run `curl` anywhere else.
- `get`/`ask` fail at once while the site rests (`REST` after a failure). `insist` is only for a button the user pressed.
- Show a saved answer at once, at any age. Fetch a newer one behind it, never in front of it.
- Never save a half answer (photo missing because the network broke) or a temporary one (callook's `UPDATING`, "too many requests").
- Check that the answer is the thing asked for: a wifi login page answers every address.
- `Fail::Away` (not reached) may be tried again every `AGAIN`: it never touches the site. `Cut` and `Refused` wait for the source's own retry time.
- A look-up command returns `Result<Option<T>, String>`: null is an answer ("nobody knows this one"), an error says why there is none. The page uses `askUntil` (`lib/again.ts`), so an open card fills in when the network returns.
- Say "no network" only where an answer is missing. No general offline mark (page Q2, 2026-12-28).
- What cannot be had again at sea is kept with `harbour::kept` in the state folder; macOS may empty the cache folder. Hills stay in the cache: they are large.

## How it works
- A dead link differs from no network: with no name lookup curl fails in 0.02 s, with lost packets it waits for its connect limit (2026-12-27).
- `Fail` is read from curl's exit code and `%{time_connect}`; 0 means it never connected. A failed TLS handshake counts as `Away`: usually a login page.
- `REST` is shorter than the page's retry of a minute, or that retry would be refused for being early.
- `Behind` runs one background job per source and repeats it while the network is away. Hearham and number stations use it; the space station has its own loop (`keep_orbit_fresh`).
- `watch_files` tells the page `numbers` and `repeaters` when a file lands.
- `hearham::state` ("saved", "getting", "failed") feeds `NoRepeaters.svelte`.
- `kept` moves a file an older version left in the cache folder, with its age.
- A try longer than `REACHED` counts as "getting": hearham.com sent 24 KB/s on 2026-12-28, so a download can take minutes.
- A download with nothing coming for `STALL_SECS` ends as `Cut`.

## Ready for offline (Settings)
- Owner, 2026-12-28: option 2 too. One row replaced Cruise ports and Aircraft types; the ports row is still on the Ships map's credit.
- `offline.rs` runs one job: hills, ports, ship names, aircraft, repeaters, orbit, number stations. It goes on when Settings closes; the page polls `offline_state`.
- A part that fails is named in the row ("Did not come: hills"). Update goes on from there: saved tiles stay, and lists under a day old are not fetched again.
- The tiles come from `hillTiles` (`lib/offline.ts`), by the code that draws the hills: the maps as they open round the location, moved by up to `MOVED`, at every closeness. Capped at `MOST`, since tiles shrink towards the poles.
- Tiles for a trip are in `trip-hills/` in the state folder and are never pruned. A new location's tiles replace them once all have come.
- Size, from a sample of tiles 2026-12-28: Denver 853 tiles, 69 MB; Miami 591 tiles, 43 MB. It took about 2 to 6 tiles a second.
- Harbour tiles are not in it: OpenFreeMap forbids collecting them in bulk (`ships.md`).
- Remove deletes hills, ports and aircraft. Repeaters, orbits, schedules and ship names are the app's own and stay.

## Cleanup
- `prune` counts `.png`, `.pbf` and `.json`, never `.jsonl` (logs). Until 2026-12-28 it skipped `.json`, so plane and call look-ups were never deleted.
- Saved look-ups go after a year (`terrain::MAX_AGE`) or past their own limit, newest kept. Not sooner: an old answer is worth having at sea.

## Seen
- 2026-12-28, `squelch serve`, simulated receiver, scratch HOME, every request sent to an address that never answers: saved schedule, route and ship card in under 0.1 s (60, 15 and 6 s before); a first look-up fails after 6 s, the next on that site at once.
- Same day, headless Chromium, network back after a dead start: number stations and an FT8 card filled in by themselves within about a minute. The repeater list likewise, with a made-up list from a slow stand-in for hearham.com.
- Only in tests or type checks: the lines on the ship and plane cards, `kept` across two disks, the app window (WebKit).
- Same day, trip download: 591 and 90 tiles started for Miami, link cut part way: ended by itself in 20 to 25 s and named the hills. With the link back the 90 finished, a tile then came with no network in under 0.01 s, and Remove left nothing of the job. The full 591 were not run to the end.
- Same day, the Settings row in headless Chromium, light: size, progress and "Did not come: hills". Not seen: dark, the app window, the maps drawn from a trip's tiles.
