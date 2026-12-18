# Utility meters at 915 MHz

- Issue "Investigate: which everyday signals can Squelch pick up" (#73). Mockup: https://claude.ai/artifact/FKKSSgf9EA1qLQ6ks6C4Hk.
- Owner, 2026-12-17: show every meter heard, the neighbours' too, with number and reading. The user can name any meter, or hide it and show it again.
- Never put a real meter number in the repo, an issue or a test. The simulator's are 5550xxxx.

## Decoder (`crates/radio/src/meters.rs`)
- Pure Rust, no library: the same on macOS and Linux.
- Formats: SCM+ (128 bits, sync 16A31E, CRC 0x1021 init 0x0971) and SCM (96 bits, 21-bit preamble 0x1F2A60, CRC 0x6F63). Both are 32768 chips/s Manchester on-off keying.
- Path: filter bank over the whole capture (`CHANNELS`, `OVERLAP`, `HOP`), power per channel, sync search, CRC, then the strongest copy of a message within 50 ms.
- The engine runs it only after `Command::SetMeters(true)`; the page sends that while `ism915` is open, on any of its tabs.
- `MIN_CLEAR` drops a message whose pulses do not stand clear of the gaps. Clearest pure noise scored 0.376 in the test, the weakest real message 0.43 (recording of 2026-12-17).
- A message does not carry its unit, so the page says "units".

## Measured
- 2026-12-17, anchor's dongle, 912.6 MHz, 2.4 Msps, 300 s from 06:56: 300 messages from 98 meters (41 SCM+, 57 SCM, 27 heard once). In 5 min 32 readings rose and none fell.
- Same file by channels × overlap (meters, share of one core on anchor): 12×2 63, 4.0%; 16×2 77, 6.0%; 24×1 81, 8.0%; 24×2 98, 8.2%. 24×2 was chosen. 48 was not tried.
- Signal over the gaps, per message: 4.0 to 17.4 dB, median 12.4. `BAR_DB` in `lib/meters.ts` follows that range.
- `bench`, one second of capture: 158 ms on anchor, 44 ms on an Apple laptop. The live share with the dongle in the app has not been measured.

## Page (`ui/src/lib/meters.ts`, `MetersScreen.svelte`)
- Names and hidden meters are in `state.json` as `meters.named` and `meters.hidden`. Only a named meter keeps its hourly readings; the others are forgotten `FORGET_MS` after the last message.
- The order is held while a row is open, so the row being typed in does not move.
- Opening the screen parks the capture at `METERS_CENTRE_HZ`. The mini waterfall shows the whole capture, because meters hop across it.
- `ism915` is in `DEAD_AIR.keep` (`lib/radio.ts`) since 2026-12-17; before, the rail hid the band until "Dead air" was ticked.
- Seen in the simulator through `squelch serve` in headless Chromium, 2026-12-17: list, name, hide, show the hidden, show again, clear a name, a reload, 700 px width, Radio and About tabs.
- Live on anchor's dongle, 2026-12-17 17:27 local, a second `squelch serve` of commit 9df743b with its own HOME: 21 meters after 30 s, 46 after 1 min, 65 after 3 min. The whole app used about 23% of one core while listening (46 s of CPU in 3.3 min).
