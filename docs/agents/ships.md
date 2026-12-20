# Ships (AIS) on the Marine band

- Issue "Ships: AIS on a map" (#81). Mockup: https://claude.ai/artifact/AQwoNMEMDdgqXbBmm1nRSE.
- Owner, 2026-12-17: a Ships tab on the Marine band (`marine`), not a rail entry. Map left, ships right (`MapSplit`). Built for a Caribbean cruise, where there is no site but ships send GPS positions.
- Owner, 2026-12-17: hull glyph turned to heading, coloured by family; grey triangle until the static report arrives; 3 sizes by length; a line to where the ship will be in 10 minutes.
- Owner, 2026-12-17: rings at 5, 10 and 20 nm around your own ship only; a ring's label shows only on hover.
- Owner, 2026-12-17: own ship = the loudest steady ship; "Not my ship" moves the guess on. NMEA output is out of scope for #81.
- Simulator MMSIs are 999000101-108, made up. Never put a real MMSI in a test.

## Decoder (`crates/radio/src/ais/`)
- Pure Rust, no library. `phy.rs` the radio, `msg.rs` the messages, `mod.rs` the ship table and the simulator.
- Channels 161.975 (A) and 162.025 MHz (B). GMSK BT 0.4, 9600 baud, ±2400 Hz, NRZI, HDLC flags and bit stuffing, CRC-16/X-25 (good residue 0xF0B8). Bytes are LSB first on air.
- Each channel: mix, decimate to 48 kHz (`SPS` 5 samples a bit), FM discriminator, 5-sample average, 5 fixed sample phases each with its own HDLC framer; a frame found by several phases is kept once.
- The slicer level comes from two tracked levels (`LEVEL_SAMPLES`, `DRIFT_SAMPLES`) gated by power over a falling floor (`ON_RATIO`); the carrier offset is learned over packets (`OFFSET_SAMPLES`). A fixed DC high-pass failed at −1500 Hz.
- Messages: types 1-3, 5, 18, 19, 24A/B. Not-available values (lat 91, speed 1023, heading 511, …) become `None`. Tested against published AIVDM sentences.
- `CENTER_HZ` 161.8 MHz holds both channels with room. The engine decodes only after `Command::SetShips(true)`; the page sends that while `marine` is open.
- A ship is forgotten `FORGET_MS` after its last message. `power_db` is the mean of the last `POWERS` messages.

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
- Own ship with no name yet reads "MMSI n · name comes within 6 minutes" (message 5/24 every 6 min).
- "Not my ship" MMSIs are in `state.json` as `ships.notMine` (last 20), never in settings.
- With no own ship, distances are from the site only while a ship is within `SITE_FAR_KM` of it; else none, and the map frames the ships.
- Land is world-atlas `land-50m`, so islands like Cozumel show.

## Recording and replay (`ais/tape.rs`, 2026-12-19)
- "Record the signal" under the Ships list (`Command::SetShipsTape`): both channels as 16-bit I/Q at `tape::RATE` 96 kHz centred on 162.000 MHz, beside the ship log, `ais-<UTC>-162.000MHz-96k.cs16`. 1.4 GB an hour, stops at `MAX_BYTES`; the line shows the size, then the saved name.
- Decode one later: `cargo run -p radio --release --example ais_tape -- <tape.cs16> > heard.nmea`. It keeps the tape's own clock (`tape::start_ms`, `Ais::process_at`).
- Replay an `.nmea` file into the app: `SQUELCH_SHIPS_REPLAY=<file> ./run.sh sim`. Messages come at their tag-time spacing; the simulator's own ships are left out.
- `bench`, 2026-12-19, Apple laptop: the recording costs 6 ms per second of capture beside the decoder's 10 ms.
- Seen 2026-12-19 in the simulator through `squelch serve` in headless Chromium: 66 s recorded (25 MB), decoded to 68 messages from all 8 ships, replayed into a fresh simulator with all 8 on the map. The real dongle's `.nmea` file is seen only in tests.
