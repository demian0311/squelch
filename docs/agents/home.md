# Near you (the home screen)

- Issue "Home screen: what is on the air near you, one click each" (#119), mockup https://claude.ai/artifact/LhsyjAHeJxZzgXVMHL6iDL, option 1, built 2026-12-25.
- Opened by the house button above the band list or `h`; the app still starts on FM. It is one of the `YOURS` screens in `App.svelte`, over the band's view.
- The column says where a fact comes from. On now and Coming up need no radio; Heard here is memory.
  - On now: a pass overhead, a voice number station, FM (`fmPicks`), far AM once dark (`nightAm`), NOAA weather, WWV (10 MHz by day, 5 after dark). With no location, a field for it.
  - Coming up, next 24 h: `nextPass`, the next number station, sunset for AM (`sunsetAfter`), bookings (`nextSlots`).
  - Heard here, last `KEEP_MS`: `home.heard` in `state.json` (planes, EMS, ships, balloons; written whenever the band is open, look or not), joined with the flight and ship logs; repeaters come from `repeaters.heard`.
- A kind checked and silent says "Nothing heard" with the time (`home.looked`); never checked says so. Balloons get a card only once one is heard.
- Bands the antenna can't hear have no card. A band with no repeater list says that, and the look skips it.

## Look around

- Never by itself (owner's question, 2026-12-25: "are we just going to cycle thru the planes"): one dongle, so it would cut off what plays.
- `STOPS` in `lib/home.ts`. A stop is the band's own screen opened under this one (`looking` overrides `view`), so its decoder starts as it does by hand. Volume goes to 0 meanwhile.
- `lookAt` goes through the `radio` view first, else the second Repeaters stop keeps the first one's `repCentre`.
- `stopLook` puts back what `startLook` saved, `lastHz` included. Everything that tunes or closes the screen calls it first (`tuneTo`, `goTo`, `closeYours`).
- Not offered while recording, during a booking, while a recording plays, or with others on the same radio (`cantLook`).
- Balloons: only the 2 MHz round the band's last frequency is heard, not all of 400-406.
- Seen 2026-12-25 in headless Chromium with the simulator: full looks of 6 and 4 stops ended on the frequency they began on; Stop, Esc and a card mid-look; no location; Denver; 760 px wide. Ships were found.
- The simulator gave no planes, tower or balloon, by hand or in a look, so finding those is not seen. Not seen: the real dongle, the app window, sound going off and coming back.
