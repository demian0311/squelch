# APRS map on 2 m

- Issue "Ham position map: decode APRS on 144.39 MHz" (#142). Owner picked it from a list of ideas, 2026-12-27. No mockup was made; the screen follows Ships and Repeaters.

## Decoder (`crates/radio/src/aprs/`)
- `phy.rs`: channel to 48 kHz, FM, tones measured over one bit at 24 kHz, compared at the six `WEIGHTS` (radios send the 2200 Hz tone louder or softer), each with its own bit clock and framer.
- The framer and CRC are AIS's `Hdlc` (`ais/phy.rs`), made for any frame length.
- `msg.rs`: AX.25 addresses, then plain, compressed and Mic-E positions, objects, items, weather, status, messages, third-party packets. Not read: telemetry, raw NMEA, `!DAO!`, PHG (dropped from the comment).
- Bytes come off the air: use `get`, never an index. A test cuts and damages every packet kind.
- Mic-E, compressed, plain and weather packets give the same values as Python's aprslib 0.7 (2026-12-27).
- `via` holds the relays that set their bit; WIDEn and such are left out, and `''` stands for a relay that gave no name.
- A station is dropped `FORGET_MS` after its last packet. Leaving 2 m keeps them.
- The engine decodes only after `Command::SetAprs(true)`: the page sends it on the APRS map and Radio tabs of 2 m, not on Repeaters, which hops the dongle.
- `CENTER_HZ` is off the channel, away from the DC spike. `APRS_CENTRE_HZ` in `lib/aprs.ts` is its twin.
- Only the North American channel is known.

## Page (`lib/aprs.ts`, `AprsScreen.svelte`, `AprsMap.svelte`)
- `sortOf` turns the symbol into one of eight kinds; the second symbol table shares only the codes in `BOTH`.
- The list is replaced when a packet came or a station went, not with every status.
- With no location the map stands on the first station placed.
- Opening it sets plain FM: Repeaters could leave DMR on (found 2026-12-27).
- The chirps are audible, as on any tuned frequency.

## Seen
- 2026-12-27, simulator through `squelch serve` in headless Chromium: 7 made-up stations in 16 s, dark 1280x800, light 800x900, a row open. No page errors.
- 2026-12-27, real dongle, 150 s at 144.7 MHz: no packet and no burst on the channel. Inconclusive: FM and NOAA weather were nearly absent at that place too, while ADS-B gave 3 aircraft.
- Not seen: a real station, the macOS window, Omarchy, no location, many stations at once. CPU cost not measured.
