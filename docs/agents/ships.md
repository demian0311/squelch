# Ships (AIS) on the Marine band

- Issue "Ships: AIS on a map" (#81). Mockup: https://claude.ai/artifact/AQwoNMEMDdgqXbBmm1nRSE.
- Owner, 2026-12-17: a Ships tab on the Marine band (`marine`), not a rail entry. Map left, ships right (`MapSplit`). Built for a Caribbean cruise, where there is no site but ships send GPS positions.
- Owner, 2026-12-17: hull glyph turned to heading, coloured by family; a plain hull until the static report arrives (a triangle before 2026-12-22); 3 least sizes by length; a line to where the ship will be, taken away 2026-12-29 (#147).
- Pointing at a ship draws a line from yours to it, its distance in miles on it (`far` on the map, `MapFar.svelte`, shared with Airplanes, notes in `aircraft.md`). With none pointed at, the picked ship has it. Only from your own ship, not from the saved location.
- It replaced the dashed rings of 5, 10 and 20 miles round your ship (2026-12-17 to 2026-12-29, owner's pick, as on Airplanes).
  - Seen 2026-12-29 on a test page in headless Chromium, made-up ships: light and dark, bow up, a picked ship, one under a mile off, an old position and no own ship (no line for either). Not seen in the app window or on the real dongle.
- Owner, 2026-12-27 (issue "Ships: show distance in miles and km, not nautical miles" (#138)): miles and km together, speed in mph, no nm or knots on screen. `Ship.speed` stays in knots. Since 2026-12-29 one unit at a time, the one chosen in Settings (`ui.md`, Units), ship sizes too.
- Owner, 2026-12-27: "especially want to know when the ships are close to what i've marked as my ship". `closeShips`: within `CLOSE_MI` of "My ship"; not round a ship only guessed.
- Close ships are the first group in the list, with the distance bold, and their map names carry it. It is a steady state: no sound and no notice outside Ships.
- Owner, 2026-12-27: a row says how near the ship will pass and when (`passOf`, `passWord`): both ships moved on from their last positions to now, then held at speed and course. Only for "My ship".
- Told for a pass within `CLOSE_MI` and `PASS_MIN`, also for a ship not close yet; "Moving away" only for a close one. Under `PASS_LEAST_MI` it gives no figure; under `PASS_LEAST_KN` of relative speed it says nothing. Moored and old positions say nothing.
- Seen 2026-12-27 in the simulator through `squelch serve` in headless Chromium, dark: "Passes 2.9 mi away in 8 min", the same by hand. "Nearest now" and "Moving away" only in tests. Not seen on the real dongle.
- Owner, 2026-12-27: a pass is also told on other screens: one chip in the notices row (`noticeOf`), the soonest within `NOTICE_MIN`, hidden while the Ships screen is in sight. A click opens Ships; × puts that ship away for `PASS_MIN`.
- Ships are heard only while Marine is tuned. On another band the last list (`coming` in `App.svelte`) counts down and says "should pass"; no new ship can be found there.
- Seen 2026-12-27 in the simulator through `squelch serve` in headless Chromium: chip on About and on FM, the click back to Ships, ×. Not seen on the real dongle.
- Not close: a ship at anchor or moored, a still one while yours is still (a port would fill the group), and any with an old position, yours or theirs.
- Seen 2026-12-27 in the simulator through `squelch serve` in headless Chromium, dark and light: the group, the map name, all three ring labels. Not seen on the real dongle or in WKWebView.
- Owner, 2026-12-17: own ship = the loudest steady ship; "Not my ship" moves the guess on. NMEA output is out of scope for #81.
- Simulator MMSIs are 999000101-108, made up. Never put a real MMSI in a test.

## Decoder (`crates/radio/src/ais/`)
- Pure Rust, no library. `phy.rs` the radio, `msg.rs` the messages, `mod.rs` the ship table and the simulator.
- Channels 161.975 (A) and 162.025 MHz (B). GMSK BT 0.4, 9600 baud, ±2400 Hz, NRZI, HDLC flags and bit stuffing, CRC-16/X-25 (good residue 0xF0B8). Bytes are LSB first on air.
- Each channel: mix, decimate to 48 kHz (`SPS` 5 samples a bit), FM discriminator, 5-sample average, 5 fixed sample phases each with its own HDLC framer; a frame found by several phases is kept once.
- The slicer level comes from two tracked levels (`LEVEL_SAMPLES`, `DRIFT_SAMPLES`) gated by power over a falling floor (`ON_RATIO`); the carrier offset is learned over packets (`OFFSET_SAMPLES`). A fixed DC high-pass failed at −1500 Hz.
- Messages: types 1-3, 5, 18, 19, 24A/B. Not-available values (lat 91, speed 1023, heading 511, …) become `None`. Tested against published AIVDM sentences.
- `CENTER_HZ` 161.8 MHz holds both channels with room. The engine decodes only after `Command::SetShips(true)`; the page sends that while `marine` is open.
- Leaving Marine pauses the decoder (`Ais::pause`) and keeps the ship table (#108, 2026-12-24); before, the table was dropped. While paused the status has no `ships`, a recording stops, and nothing is decoded.
- `Ship.away_ms` is the time paused since its last message; the own-ship guess does not count it as silence.
- `Known` (name, callsign, type, size) outlives the ship's 20 minutes in memory, and `shiplog::known` reads `KNOWN_DAYS` of it back from the log on the first `SetShips(true)`, on its own thread, real dongle only. What the ship sends always wins. Not the destination: it changes.
- Seen 2026-12-24 in the simulator through `squelch serve` in headless Chromium: 8 ships, FM for 4 s, back, the same 8 with their names within 1.4 s. The owner's real log read back 28 ships, 21 named, in 5 ms.
- Real dongle, 2026-12-24, from the ship log: after an app restart the own ship had its name and size in its first message. Over the next 14 minutes the table never started over. The owner confirmed that another band and back keeps the ships.
- A ship is forgotten `FORGET_MS` after its last message, away or not. `power_db` is the mean of the last `POWERS` messages.

## Measured
- Tests, 2026-12-17: GMSK decodes at ±1500 Hz offset and any bit timing at amplitude 0.02 (about 14 dB over the noise in the channel). 0.014 decodes only with a perfect offset.
- Sweep of slicer constants, 2026-12-17: LEVEL/DRIFT 40/160 and 40/320 pass at 0.02; 20/80, 60/240, 80/400 fail.
- `bench` example, one second of capture, Apple laptop, 2026-12-17: 10 ms for both channels.
- Seen in the simulator through `squelch serve` in headless Chromium, 2026-12-17: 8 ships, own-ship guess CORAL TIDE after 2 min, rings with the hover label, "Not my ship" (no next guess: the rest are equally loud), empty Earlier tab.
- Not yet heard on a real dongle: anchor is inland. First real test is the cruise.

## Ship log (`crates/radio/src/shiplog.rs`)
- One JSON line per ship at most every `EVERY_MS`, or at once when its name, type or destination changes; one file per UTC day in `~/.local/state/squelch/ships/`. Day files and pruning are `airlog.rs`'s.
- Written only from a real dongle, never the simulator. `ships_heard(days)` folds it into ships per day for the Earlier tab.
- macOS folder: `~/Library/Application Support/squelch/ships/` (`airlog::log_dir`), out of `~/Library/Caches` since 2026-12-19.
- Every message heard also goes to `<day>.nmea` beside the day file (2026-12-19, issue "Feed ships to AISMesh" (#96)): `!AIVDM` lines with an NMEA 4.0 tag block `\c:<unix s>,t:<power dB>*hh\`. Never pruned; real dongle only.
- `ais/nmea.rs` writes and reads those lines (armour, fill bits, 60 characters a part, multipart, checksum). Tested on the published sentences in `msg.rs`.

## Page (`ui/src/lib/ships.ts`, `ShipsScreen.svelte`, `ShipsMap.svelte`)
- Opening the screen parks the capture at `SHIPS_CENTRE_HZ`.
- Own-ship guess (`guessOwn`): a ship moored/at anchor (status 1/5) or under `SLOW_REPORT_KN` may be silent `OWN_RECENT_SLOW_MS` (3.5 min), others `OWN_RECENT_MS`; slow Class A/B report every 3 min (#95, 2026-12-19, tests only).
- A ship with no position yet reads "Position comes within 3 minutes" (`placeDue`), for `OWN_RECENT_SLOW_MS` after it is first heard. Name (type 5) and position (types 1-3) are separate messages (#148, 2026-12-29).
- While no ship has sent a position, the map opens where the log last had your ship, else the loudest (`toPlace`, `shiplog::last_placed`), not older than `LAST_PLACED_MS`, framed as wide as it can have sailed since. No hull is drawn there.
- Seen 2026-12-29 through `squelch serve` (simulated receiver) in headless Chromium, the owner's log of that morning replayed with the position moved from 105 s to 30 s after the name: the Bahamas, then the moored ship. Not seen: WKWebView, the real dongle.
- A destination is not a place: typed by the crew, and the next port. Owner's log, 2026-12-29: "US PCN" while moored in the Bahamas; UN/LOCODE has USPCN as Port Clinton, Ohio, and Port Canaveral as USPCV.
- Where a ship is going (`lib/going.ts`, #149; owner, 2026-12-29: "only when hovered or selected"): a dotted line to the port with its name, distance and arrival; at the map's edge an arrow when the port is outside.
- `PORTS` there holds the harbours of `ui/scripts/harbours.py` with the spellings crews use. A text that is not in it draws nothing and the card shows it as typed. A name many ports share is listed only with its country.
- The UN/LOCODE list is not bundled: its reuse terms are unclear, and it reads USPCN as Ohio and USSJU as Oregon.
- `eta` (type 5) is month, day, hour, minute in UTC, no year: the nearest one, and none once past. Nothing is drawn within `THERE_KM` of the port, or for one the ship cannot reach (`FAR_KM`, `FAST_KMH`).
- Seen 2026-12-29 through `squelch serve` (simulated receiver) in headless Chromium, the owner's log replayed: picked, pointed at, neither; port on and off the map; light and dark. Only in tests: other ships' texts. Not seen: WKWebView, the real dongle, a turned map.
- Own ship with no name yet reads "MMSI n · name comes within 6 minutes" (message 5/24 every 6 min).
- The guess needs `OWN_LOUDER_DB` over every ship still heard, also one heard for under `OWN_HEARD_MS` or with no position (#99, 2026-12-22). Before, a sole candidate skipped the check. Rules re-run in a script on the real 39-minute log from land at Port Canaveral, 34 start times: 776 s of wrong guess before, 9 s after.
- Owner, 2026-12-22: the listener may be on land, so the guess reads "You may be on", and "I'm on land" stops it. It must be reversible and not remembered long: "I'm on a ship" undoes it, it is in memory only, and it runs out after `ANSWER_MS`.
- Seen 2026-12-22 through `squelch serve` in headless Chromium, real log replayed: the guess, "I'm on land", "I'm on a ship" and the guess back. The 6-hour end is not tested.
- The guess's three answers are one row from edge to edge of its box (`.answers`), at the panel's narrowest too (owner, 2026-12-26: "bad design" when the third wrapped under the anchor).
- Owner, 2026-12-23: "My ship" settles the guess (`ownShip`, #106): the box becomes a yellow first row, "Your ship"; the undo, "Not my ship", is in its card. In memory only.
- Owner, 2026-12-25: any listed ship can be made yours: "My ship" is in its card (#122). It replaces an earlier pick and ends "I'm on land" (`setMine`).
- The card's own-ship line is at its top and is scrolled into view on a pick: at the bottom it was under the fold.
- Seen 2026-12-25 in the simulator through `squelch serve` in headless Chromium: "My ship" from the card while "On land", a second ship picked, "Not my ship". Not seen on the real dongle.
- "My ship" stays on the map and in the list as last heard for `PLACE_MS` after its last position (`withMine`, `mineKept`; owner, 2026-12-25), though the engine drops it after `FORGET_MS`. A ship only guessed is not kept.
- "My ship" is forgotten once it is too old to show and has been out of the engine's list for `MINE_GONE_MS` while Marine is open. Time away from Marine does not count.
- Seen 2026-12-25 through `squelch serve` in headless Chromium, the drop and the clock made by the script: kept at 30 min, heard again, gone at 3 h. Not seen on the real dongle.
- No distances are measured from your ship once its position is older than `MEASURE_MS`. A kept ship does not count as heard and does not feed `whereabouts`.
- Seen 2026-12-23 in the simulator through `squelch serve` in headless Chromium, `first_ms` and the clock moved by the script: yes, card, undo, ship missing 2 s (kept) and 6 min (asked again). Owner, 2026-12-24: it works on the real dongle.
- "Not my ship" works like "I'm on land" (owner, 2026-12-22): in memory only, forgotten after `ANSWER_MS`, and undone on the ship's card ("Undo"). The old `ships.notMine` in `state.json` is no longer read.
- With no own ship, distances are from the site only while a ship is within `SITE_FAR_KM` of it; else none, and the map frames the ships.
- The saved location is not drawn on the Ships map (owner, 2026-12-25): it was an unlabelled yellow dot beside your own ship, and at sea it only marked where "I'm here" was last clicked.
- Rows are grouped Close to your ship, Moving, Not moving, No position yet (`rowGroups`). A ship with no name is "US ship" by its MMSI's first three digits (`flagOf`, `mids.json`, taken from Wikipedia's copy of the ITU table 2026-12-22). `kindWord` names tugs, pilots and law enforcement.
- An MMSI under 10,000,000 is a shore station (00MIDxxxx): one line under the list, never a ship, a mark or the own-ship guess (`isStation`).
- Speed 1022 means "102.2 kn or more" and is read as unknown; a moored ship sent it, real dongle, 2026-12-22.
- No hover card on a ship: it repeated the label (owner, 2026-12-22).
- Pointing at a ship on the map or at its row lights both (`hoverId` in `ShipsScreen.svelte`; owner, 2026-12-27), as on Airplanes: a line round the hull (`.rim`, notes in `aircraft.md`), no fade behind a picked ship, a filled row. The "You may be on" box counts as its ship's row.
- A ship picked in the list comes into view (`show` on the map, `viewHolding`; owner, 2026-12-27): the map moves, widens when it must, and keeps what was in its middle. Before, it centred on the ship and lost the place. A pick on the map moves nothing.
- Seen 2026-12-27 on a test page in headless WebKit (light) and Chromium (dark), 24 made-up ships, one of them 100 nm off. The owner confirmed it in the running app the same day; with live or simulated ships is not known.

## Rows (2026-12-30, issue "Ships list: rows wrap, the age ticks in every row, names are in capitals" (#157))
- Owner, 2026-12-29: "i dont like how things wrap", "i don't like all caps for names". Picked option 1 of three from a mockup: two fixed lines.
- A row is two lines that never wrap, cut with "…" and whole in the tooltip: name and distance, then what it is and its speed. Status shows in place of a speed; course and destination are in the card.
- The second line gives way to what matters more, in this order: an old position, a close pass, a position still to come (`urgent`).
- The arrow beside a distance points the way to the ship as the map is turned now (`upNow` in `ShipsMap.svelte`); the letters are in its tooltip.
- "My ship" has a large picture on the water (`yourShip`). With the list under the map (`STACK_UNDER` in `MapSplit.svelte`, repeated in the `ships` container query) it is a plain row: the picture filled the whole list.
- `niceName`: AIS has capitals only, so a name is put into words everywhere `shipName` is used. Short forms stay: `KEEP_CAPS`, any word with no vowel, any with a digit. A short form with a vowel that is not listed comes out as a word: add it there.
- Seen 2026-12-30 in the simulator through `squelch serve` in headless Chromium: panel at 338 px and under the map, light and dark, an open card, page clock moved on 5 min. The narrowest panel too, with every ship old: "Last seen" was cut there, so it reads "Seen". Not seen: the app window, the real dongle, the Earlier tab with ships in it.

## Age of a position (2026-12-25)
- Owner, 2026-12-25: show when the last position came and how sure the place on the map is. `placeAge` in `lib/ships.ts`.
- A ship stays drawn at the last position it sent, never moved on by guess. Its age is always in its card; in its row and the "You may be on" box only once old (owner, 2026-12-29: "X s ago is lame").
- Old means silent longer than `ownSilenceMs`: the map label gets the age, and the row's second line reads "Seen 10:57 PM" and "within n mi" in orange (`lastSeen`). The row's picture is an outline when the map's hull is faded (`unsure`).
- The hull fades when `unsure`: at once when old for a moving ship, after `MEASURE_MS` for one that stood still. Owner, 2026-12-29: their moored ship faded after one missed report, "that seems weird" (moored ship fade, #150).
- Seen 2026-12-29 in the simulator through `squelch serve` in headless Chromium, page clock moved on: at 5 min the moored ship was solid and the 7 moving ones faded; at 21 min all were faded. Not seen on the real dongle.
- "Within" is the last speed times the age (`driftKm`). A ship that stood still or sent no speed gets the age only.
- A solid circle of that size is drawn round your own ship and the picked one only, once larger than the hull. No fill: it tinted the whole sea close in.
- The line to a ship is not drawn while your ship's position is old and it was moving (owner, 2026-12-25, said of the rings it replaced): it would measure from the wrong place. A moored ship keeps it.
- The map's own framing widens in its steps so your ship's circle fits once its position is old (`roundKm`), north up or turned; a view the user zoomed stays.
- Seen 2026-12-25 through `squelch serve` in headless Chromium, the owner's log of that day replayed, page clock moved on: guess, own ship, picked ship, light and dark. Not seen: WKWebView, a busy harbour.

## Course up (2026-12-23, issue "Ships map: turn it so your ship's direction of travel is up" (#107))
- Owner, 2026-12-23: a compass button above the zoom buttons, picked from 3 options, mockup https://claude.ai/artifact/T56W8mrKMJBvLkimZVgyZx, plus the direction in letters and degrees, shown at the top of the turned map.
- Only with an own ship that has a position and a direction; else north up and no compass. The choice is `ships.courseUp` in `state.json`, a layout key.
- `shipUp`: heading, else the course while it moves, else the last direction. Owner, 2026-12-25: the hull must point straight up (issue "Ships map: with the compass on, your ship leans" (#129)); course was first until then.
- Own ship under way, owner's log: heading minus course median +0.8° on 2026-12-24, -9.2° on 2026-12-26 UTC (crabbing). Heading steps p99 1.0°, course steps p99 up to 5.6°.
- Seen 2026-12-25 through `squelch serve` in headless Playwright WebKit, the owner's log replayed: heading 115°, course 124°, hull upright, line ahead leaning right. Not seen in the app window.
- Owner's real log, 2026-12-23: course steps between reports median 0.4° (max 1.3°) on the own ship at 20 kn, median 83° (max 178°) on a stopped ship whose heading moved 1° at most.
- Points are turned about your ship right after `toKm` (`spot`), so view, labels, drag and zoom are in turned km. Only the ground is a rotated group, and hulls subtract `up`. A new thing on the map goes through `spot`.
- `viewBox` is the box round the turned view's corners, so close in it asks for more tiles than north up.
- `frameAhead` puts your ship `SHIP_LOW` under the middle. When the map turns, a zoomed or dragged view with your ship in it keeps the ship's place on screen; one of another place turns with that place.
- A zoomed or dragged view is in km from the origin (`measureFrom`). When the origin becomes something else ("My ship", "I'm on land", another guess), `reanchored` keeps the view's ground; until 2026-12-27 the map jumped by the distance between the two (#139).
- Owner, 2026-12-27: "My ship" keeps the map still, and moves it only when the ship is out of view (`mark`). A turn that comes with it goes round that ship.
- Seen 2026-12-27 in the simulator through `squelch serve` in headless Chromium: ship marked in a zoomed view, north up and turned, and "Not my ship", each on the same pixel. Not seen in the app window or with real ships.
- Seen 2026-12-23 through `squelch serve` in headless Chromium, the owner's real log replayed: the own ship at sea, a stopped ship in Port Canaveral on fetched tiles (no seams), turn, zoom, turn back, choice kept over a reload. Not seen: WKWebView, a drag to another place while the ship turns, the direction moved under the credit (`CREDIT_BESIDE_PX`).

## Look-ups (`crates/radio/src/shipinfo.rs`, 2026-12-22, issue "Ships: the card says nothing beyond what the ship sends" (#103))
- Owner, 2026-12-22: names offline from the FCC, photo and facts from Wikidata when a ship is opened.
- Names: `data/ship-names.txt`, MMSI and ship name from active FCC ship licences, US ships only. `ui/scripts/shipnames.py` writes it; a push updates every app. Never add the licence holder: many are private people.
- The app fetches it from the main branch when the Ships screen first has a nameless ship, and with the harbour maps in Settings. Kept in the state folder, refetched after `NAMES_FRESH`, an old copy still answers.
- An FCC name (`Ship.listed`, `withListed`) shows only until the ship sends its own, and the row says "FCC licence". It can be the legal name: A Shortfall of Gravitas is MARMAC 302.
- An MMSI is reused: 368456000 was tug PACIFIC VICTORY, now BOB. The script takes the newest active licence.
- Wikidata: SPARQL, `wdt:P587` is the MMSI; 38,450 ships have one, 8,687 with a picture (2026-12-22). Answers are kept in `ship-info/` in the state folder for `INFO_FRESH`, "unknown" too; offline an old one still shows.
- Wikidata answers in 0.1 to 15 s (9 asked, 2026-12-22), so the card says it is looking. It answers 403 to a bare `curl` User-Agent.
- Wikidata can be wrong: it says the US Navy runs USCGC Vigilant. So its facts stand apart from what the ship sent, under "From Wikidata".
- Photos are on Wikimedia Commons under many licences, so author and licence are always shown.
- Not usable: Coast Guard PSIX refused the query, MarineTraffic and VesselFinder answer 403 to scripts. VesselFinder is a link only.

## Ship drawings (`lib/shipart.ts`, 2026-12-22, issue "Ships map: draw each kind of ship so it looks like one" (#105))
- Owner: a cruise ship "should look more like a cruise ship and not a freakishly long dart. same for other boat types". Picked option 1 of https://claude.ai/artifact/32TVuLQbM8B4R2B8VWbbRc: from above on the map (`DECK`), from the side in the list (`SIDE`).
- A drawing is a list of flat `Layer`s, the hull first: only the hull takes the family's colour (yellow for your own ship) and the dark edge. One path per colour keeps the page small.
- `DECK` is `DECK_WIDE` by `DECK_LONG` units, bow up, stretched to the ship. `hullSize`: true length once over `LEAST_PX`; true width, but at least readable while small, so width grows without a jump as you zoom in (tested).
- `shipFamily` splits what was `pleasure` into `sail` and `motor`, and takes `tug`, `patrol` and `service` out of `other`. `other` (dredgers, barges, types 90-99) is a flat working ship with a crane.
- `artOf`: a passenger ship under `CRUISE_FROM_M` is drawn as a ferry. AIS does not tell a container ship from a bulk carrier, so every cargo ship shows containers.
- Seen 2026-12-22 on a test page with the real components in WKWebView (dark) and headless Chromium (dark and a made-up light theme): the owner's log from Port Canaveral at 20:33 plus made-up ships of the other kinds, the list and the guide's key. Not seen in the running app or on Linux; the cost of drawing many ships is not measured.
- A new family needs `FAMILIES`, `FAMILY_WORD`, `FAMILY_COLOUR`, `DECK`, `DECK_RATIO` and `SIDE`. The Marine guide's key is built from them (`shipMarks`), so it cannot go stale.

## Shadows from the sun (2026-12-25, issue "Airplanes and Ships maps: shadows from the sun, to show altitude and ship height" (#125))
- `lib/shadow.ts`, for this map and the Airplanes map. Owner picked option 1 of https://claude.ai/artifact/Q86i6zXcdGzWtedq6FA1tb: the real direction, the distance shortened.
- Owner, 2026-12-25: at night the moon casts them, from its real place (`lib/moon.ts`). Fainter than the sun's, by how much of the moon is lit, and full strength only once the sun is `DUSK_DEG` down. None with both down or a thin moon (`FAINTEST`).
- Checked against the astronomy-engine library at 400 places and times, 2026-12-25: the moon within 0.4 degrees, the sun within 0.01.
- `lightAt` (from `sunAt` in `lib/sun.ts`) is asked for the map's centre once a minute, not per status. A sun near the horizon casts a fainter shadow.
- AIS sends no height. `TALL` guesses it by kind as a share of the drawn length; it is for the shadow only, never shown as a number.
- Owner, 2026-12-25: ship and plane shadows are consistent: the same tone, least distance (`LEAST_PX`) and answer to a low sun (`reach`). But a ship keeps its deck: shown a plain hull outline like a plane's, the owner chose the detailed one.
- A ship's shadow is one path: the hull and each thing on it drawn out away from the sun, as they stand on the water, all wound the same way so overlaps fill as one. No blur (page cost).
- What stands on the hull casts the outline of the `DECK` layer that draws it (`TALL` holds the layer's number), so its shadow is as round as the drawing. Masts, and blocks drawn square, are plain blocks. Reordering `DECK` layers means changing `TALL`.
- The swept hull is cut from its curves (`outline`), never from their handles: owner saw dark corners past the hull on the sun's side, 2026-12-25. `around` fills hollows, so the fast ferry's two hulls are cast apart. Tested for every kind.
- It is made in the ship's own frame and turned with the hull, so a turned map needs nothing more. All shadows lie in one group under every ship.
- Owner, 2026-12-25: "a shadow is a shadow", so two that overlap are no darker. The shapes are solid `--map-shadow` and their one group is made faint (`--map-shadow-depth` times the light's strength); never put the opacity on each shape.
- Seen 2026-12-25 on a test page with the real map components and made-up planes and ships, headless Chromium: afternoon light, morning dark, night, a picked plane, a turned ships map; the same day by moonlight, light and dark. Not seen: the running app, real signals, WKWebView or WebKitGTK.

## Map ground (2026-12-22, issue "Ships in port are drawn on land and in one pile" (#98))
- Owner, 2026-12-22: a harbour map, and it must all work well offline. Mockup: https://claude.ai/artifact/GCUN89s2WjsyPnZs12hhbX.
- Three layers, `lib/harbour.ts` and `lib/coast.ts`: downloaded ports over fetched tiles over the world coastline. All but the last are drawn up to `DETAIL_HALF_KM`.
- Owner, 2026-12-22: the ports are not in the app, because most users do not need them. 0.4.0 still has them inside. They are an optional download (`HarbourPorts.svelte`, `ports.svelte.ts`), in Settings → Downloads and on the map.
- Port maps are found from the map (issue "Ships map: port maps for offline use are hard to find" (#116), owner picked option 1, 2026-12-25, mockup https://claude.ai/artifact/L8qyYF4psZUGW7akaEbt9D).
  - `MapCredit.svelte`: the credit is a button, with "Save ports" beside it until they are saved; it opens the map's sources and the `HarbourPorts` row of Settings. Escape or a click elsewhere closes it.
  - The `rough` note has its own "Save ports" button, gone once ports are saved: a harbour still rough then is not in the download.
  - Seen 2026-12-25 through `squelch serve` (simulated receiver) in headless Chromium, dark and light, 700 to 1400 px: download, remove, and with the network blocked both errors. Not seen: the macOS window, the credit beside a turned map's direction.
- The file is `data/harbours.json`, read from the main branch on GitHub, so a push updates it. A new layout needs a new file name. It is kept as `harbours.json` in the state folder.
- Seen 2026-12-22 through `squelch serve` in headless Chromium: Download (547 KB on the wire), Remove, the error with the network blocked, then a restart with the network blocked and the real log replayed on the downloaded Port Canaveral.
- `ui/scripts/harbours.py` writes it from OpenStreetMap through Overpass, ODbL. To add a port, add it to `PORTS` there and run the script for it; the others stay. Each is a box `HALF_KM` each way. Ports in `PORTS` but not in the file got no answer yet.
- Piers are `--map-pier`: the land colour by day, because the green shoreline is as bright as the water and hid thin piers (#111); the shoreline colour by night. Seen 2026-12-25 on a test page with the real map (Nassau, Port Canaveral, St Thomas, a rough coast), headless Chromium, light and dark; not with OpenFreeMap tiles.
- Colours: the night chart in `ui.md` (#101). The shoreline (`.shore`) is drawn under the water so only its land side shows, and cut at each box (`.cut`); a thin stroke on `.water` hides the hairline where two boxes meet.
- Ships stand out from land (#101, 2026-12-22): never shorter than `LEAST_PX`, fills lightened towards `--fg-bright` (`hullFill`), a thick dark edge.
- Regional files (`--pbf`) are the way round a busy Overpass; an island can be in two (St Maarten), so give them in one run. Look at every new port drawn: a missing half shows as open sea.
- Overpass, 2026-12-22: the main server answered 502 "at capacity" most of the time; the kumi.systems and private.coffee mirrors answered 200 with an error page (no database). The script keeps each raw answer, so run it again for the rest.
- Elsewhere: OpenFreeMap vector tiles (`crates/radio/src/harbour.rs`), zoom 14 close in and 12 farther out, fetched only for what the map shows and kept in `harbour-tiles/` in the state folder, not the cache folder (macOS may empty that).
- OpenFreeMap's terms (read 2026-12-22): no bulk collecting, 4 requests at once, own User-Agent. So its tiles are never bundled.
- Water is filled `nonzero`: a tile can hold a bay's shape over the ocean's, and with `evenodd` the two cancelled to land (north of St Thomas, issue "Ships map: a bay north of St Thomas is drawn as land when zoomed in" (#137), 2026-12-27). It needs holes that run the other way round: true of vector tiles by their specification, and of all ports in `harbours.json` that day (both rules gave the same water on a grid of points).
- After a failed connection no tile is asked for during `REST` (`network.md`); a wifi login page is refused (`is_tile`, `address_in`).
- Close in with neither port nor tile, the coastline is faint and dashed and the map says so (`rough`).
- Hills since 2026-12-25 (#118): the shared ground in `ui.md`.
- World coastline: world-atlas `land-10m`, cut flat in `coastPath`. d3-geo's `clipExtent` read it inside out and filled the sea; the 50 m file had no harbours and put ships on land.
- `frameShips` frames the group round the middle ship, so one far ship does not press a harbour into one spot; it moves in steps. Picking a ship out of view brings it into view.
- No line ahead of a ship: owner, 2026-12-29, "not sure what it's buying us". The hull shows where it points, the wake where it came from; speed, course and heading are on the card. `ahead` stays for `shipPlace`.
- Wakes (issue "Maps: smoke behind planes, wakes behind ships" (#147)): flat round bubbles behind a moving ship, in the style of the ship drawings, and nothing else (owner, 2026-12-29). No V, no pale path, no curls at the bow.
- Owner, 2026-12-29, of the first V (straight lines) and foam (a slab with a cut end) close in: "looks lame", "there should be a fade", "more like a boat wake". It had been judged only far out: look at a wake close in too.
- The second try, a fan with curved waves, flecks and curls at the bow, "kind of sucks" (owner, same day): it read as a comet with fins, and its long strip had seams.
- The third try, torn foam made from noise, was "an oddly realistic attempt at bubbles", and its pale path along the last 30 minutes "the long gray area" (owner, same day). Do not bring either back.
- `lib/foam.ts` `bubbles`: large and close together at the stern, then smaller and fewer, over paler rims (`RIM`). The same scatter at every look, laid along the path the ship sailed. They reach farther with speed, up to `FAST_KN`.
- One gradient round the stern fades them for all ships: each is drawn one unit long and scaled.
- `backPath`: behind a ship just heard the first stretch is a guess from course and speed, `GUESS_MS` of sailing or half the length of the bubbles, so far out it does not look moored.
- `lib/wake.ts` keeps the places: from the ship log once (`ship_tracks`, `shiplog::tracks`), then from each status. Under `MIN_MOVING_KN` nothing is added, so a moored ship has none. A stretch over `GAP_KM` not heard is left open: a straight line could cross land.
- They start at the stern: an old position's hull is see-through and would show them.
- Seen 2026-12-29 through `squelch serve` in headless Chromium, the simulator's ships with and without a made-up past, light and dark, far out and with a hull 200 px long. Zoom frames 17 ms median, 53 ms worst. Not seen with live ships, in WebKit or turned.
- Seen 2026-12-22 through `squelch serve` in headless Chromium: the owner's real log from Port Canaveral replayed with the network blocked, 10 ships, each in the water, cruise ship along its berth; simulator with the network, tiles round Cozumel.

## Names on the map (2026-12-24, issue "Ships map: name the seas, nations and islands" (#110))
- Owner, 2026-12-24: seas, nations and islands, no port towns. Mockup: https://claude.ai/artifact/GZnSp1x3pzXotw2debvUFG.
- `ui/scripts/places.py` writes `lib/places.json`: seas and nations from Natural Earth, islands from Wikidata (CC0) through QLever. Wikidata's own endpoint timed out on the same query. Bundled, so it works offline.
- An island is kept only if Natural Earth draws it, one name to a shape. Without `known_enough` an islet named the big island beside it (Nosy Lonjo for Madagascar); without `ONE_ISLAND` New Providence and Viti Levu lost their names to their nations.
- `lib/places.ts`: `namesIn` picks what the view can carry and runs only when `viewStep` changes; `placeNames` fits them on each status. Ships and their labels have the room first, then nations, seas, islands by size.
- No coast, named line, map button, credit or direction badge goes through a place's name (owner, 2026-12-25, issue "Maps: names cross coasts and the dashed lines, and the lines are too bright" (#133)). It is tried on its land, then beside it in 8 directions out to the last of `GAPS_PX`; a sea's slides up or down. With no clear place it is left out until closer. Mockup: https://claude.ai/artifact/K8mUx79CsJttrJLzYzTmyu.
- `coastIn` finds the shore once per `viewStep`; `crossings` sorts it into squares on each redraw. Measured 2026-12-25 in node: at most 1.2 ms for that and 0.2 ms to place the names (Norway, widest view).
- A ship's name takes the first free side with no coast through it, else the first free side: it is never lost to a coast (owner, 2026-12-26). Not at `DETAIL_HALF_KM` or closer. `lib/shore.svelte.ts` finds the coast once for ships and places.
- The coast that names avoid is Natural Earth's. Close in, a harbour map's shore is finer, so a name can still touch it.
- Seen 2026-12-25, real map components on a test page, headless Chromium: Puerto Rico light and dark, the Bahamas, Mexico on the Airplanes map; 2026-12-26 ships beside coasts, north up and turned. Not seen: the desktop window, WebKitGTK.
- A nation's or island's name over `LINE_CHARS` goes on even lines (`nameLines`); a sea's stays on one (owner, 2026-12-24).
- `PlaceNames.svelte` draws them for this map and the Airplanes map; each map gives it the boxes to keep clear of (`taken`). `lib/world.ts` loads the coast and the names once for both.
- A sea's name stands at the grid point with the most open water round it. None at `DETAIL_HALF_KM` or closer: the harbour data's shore does not match the seas' outlines.
- Natural Earth starts the Sargasso Sea at 70° W. `LIMITS.widestKm` went from 400 to 800 so it can be seen from the Bahamas.
- Seen 2026-12-24 through `squelch serve` (simulated receiver) in headless Chromium, the owner's real log of that morning replayed: HARMONY OF THE SEAS off Eleuthera, light and dark, 12 km to the widest view, a wheel step redrawn in about 17 ms. Only in tests: a turned map, the date line. Not seen: WKWebView.

## Sea floor and named lines (2026-12-25)
- Owner, 2026-12-25: "what else can we put on the water, like equator and stuff?" Picked sea floor and named lines from ten ideas, always shown, offline: https://claude.ai/artifact/NQdgD9BwthmgZW5JNZu7Tv. The other eight are not built.
- Both are on this map and the Airplanes map, not on Repeaters, FM or AM (`floor` on `MapGround`; `PlaceNames` draws the lines).
- `lib/depth.png` is the whole world at 0.1°, about 1 MB, in the app. `ui/scripts/depth.py` writes it from NOAA ETOPO1 (free to use, no credit needed); its download is about 40 MB.
- A pixel is a code, not metres: `STEPS` codes to each of `BANDS`, the same in `depth.py` and `lib/seafloor.ts`. Change both.
- A band's edge lies between two codes. With a code right on the edge, flat sea bed came out as a pattern of squares.
- Only water joined to the ocean or the Caspian counts: the beds of the Great Lakes are below sea level too, and came out as pale patches.
- `seaPixels` draws a picture for the hills' frame (`seaFrame`), about 30 ms each in headless Chromium. A turned map at its widest goes past the hills' largest frame, so the sea's grows; the hills still end there.
- Shown only from `FLOOR_HALF_KM` out, on both maps. Owner, 2026-12-25, of closer views: "it just looks like blobs up real close. too crowded, not helpful". The named lines stay at every zoom.
- Colours are `seaFloor` in `theme.ts`: the shallowest is the chart's water, deeper is darker. Paler shallows were lost beside the land, most by day (owner, 2026-12-25), so the pale strokes along the shore go too while the depth shows.
- The steps between shades (`DEEPER`) were halved the same day: owner, "less contrasty, make it generally more subtle in dark and light mode".
- 4500 to 7500 m is one shade: a border at 6000 m speckled the Atlantic's plains.
- A sea's name reads on the first `FLOOR_BANDS` at `FLOOR_CONTRAST`.
- `lib/namedlines.ts`: equator, tropics, polar circles, prime meridian, date line (Natural Earth's, thinned by hand). A line is cut to the view, because a dashed line thousands of km long is slow close in.
- `dash` moves the dashes with the map while it is dragged. A line's name goes before the names of seas, nations and islands, after ships, and keeps off coasts and other lines.
- The lines are faint dots in the sea names' blue, not yellow dashes: owner, 2026-12-25, "should be more subtle" (names and lines on the maps, #133). Their names have an outline in the water's colour, seen only over land.
- Seen 2026-12-25, real map components on a test page, headless Chromium: Bahamas, Fiji with the date line, English Channel, Lake Michigan; light and dark, turned, widest zoom.
- Seen 2026-12-25 in WebKit (`squelch serve`, simulated receiver, an off-screen WKWebView): the sea floor on the Ships screen. Not seen: the desktop window, WebKitGTK, real ships, an Omarchy theme, the frame time of a drag.

## Recording and replay (`ais/tape.rs`, 2026-12-19)
- "Record the signal" under the Ships list (`Command::SetShipsTape`): both channels as 16-bit I/Q at `tape::RATE` 96 kHz centred on 162.000 MHz, beside the ship log, `ais-<UTC>-162.000MHz-96k.cs16`. 1.4 GB an hour, stops at `MAX_BYTES`; the line shows the size, then the saved name.
- Decode one later: `cargo run -p radio --release --example ais_tape -- <tape.cs16> > heard.nmea`. It keeps the tape's own clock (`tape::start_ms`, `Ais::process_at`).
- Replay an `.nmea` file into the app: `SQUELCH_SHIPS_REPLAY=<file> ./run.sh sim`. Messages come at their tag-time spacing; the simulator's own ships are left out.
- `bench`, 2026-12-19, Apple laptop: the recording costs 6 ms per second of capture beside the decoder's 10 ms.
- Seen 2026-12-19 in the simulator through `squelch serve` in headless Chromium: 66 s recorded (25 MB), decoded to 68 messages from all 8 ships, replayed into a fresh simulator with all 8 on the map. The real dongle's `.nmea` file is seen only in tests.
