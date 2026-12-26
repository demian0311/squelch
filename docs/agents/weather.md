# Rain on the maps

- Issue "Maps: live weather over the ground, with a toggle" (#126). Owner picked option 1, rain radar, 2026-12-25; mockup https://claude.ai/artifact/NpnXGmkoT3U7LbEdBHedBZ. Satellite clouds hid the map.
- Airport wind and low cloud (METAR, option 2) was built and taken out again on 2026-12-25: the owner did not want the marks on Ships, then on Airplanes. Do not propose it again; the code is in 98bfce0.
- On the five maps that share `MapGround.svelte`: Airplanes, Ships, Repeaters, FM, AM, and the panels that use the same maps. Not on the FT8, Space station and number stations maps.
- One switch for all maps (`lib/rain.svelte.ts`, state key `maps.rain`), on at first (owner, 2026-12-25: "just show the weather no matter what"; it was off for some minutes). Off fetches nothing. The button is in `MapZoom.svelte` (`weather`).
- With no network the button is left out (`rain.offered`, owner, 2026-12-25): the browser says offline, or a request got no answer and there is no picture from before. It is tried again every minute, and an answer brings them back.
- A map closer than `LARGEST_CELL_PX` per km (`tooClose` in `lib/rain.ts`) has no rain and fetches none (owner, 2026-12-25: "zoomed in a lot we should not show the weather overlay"). The radar's squares are about 1 km; the owner's map drew them 33 px wide.
- The limit goes by the size on screen, not by zoom: a tall map keeps rain closer in. The button stays, dimmed, with "Zoom out for rain and snow", so the buttons over it do not move.
- The switch is read when a map asks, not when the module loads: `store.load()` is not done then, and the saved choice was lost (seen 2026-12-25).

## Source (`crates/radio/src/rain.rs`)
- NOAA mosaics over WMS at opengeo.ncep.noaa.gov, layer `<region>_bref_qcd`, no key; capabilities say fees and access constraints "none" (read 2026-12-25).
- `MOSAICS` holds the five regions and their boxes. The boxes are wider than the radars reach, so an empty picture means no rain OR no radar: never write "no rain" from it.
- Two requests per mosaic: capabilities for the newest time, then the picture of that time, so the engine knows the radar's own time (`at`). The page does not show it.
- One mosaic that does not answer fails the whole: its part would look dry.
- Nothing is on disk. The request tells NOAA the area in view, in steps of the grid.
- Rejected: RainViewer (zoom 7 at most, personal and educational use only, their docs 2026-12-25).

## Picture (`lib/rain.ts`, `MapRain.svelte`)
- Pictures stand on the hills' grid (`hillsFor`), so a moving ship or a small drag asks for nothing new.
- `paint` reads dBZ back from NOAA's colours (nearest on its legend, `NOAA`) and draws one colour in the three `STRENGTHS`. Under the first it is noise and is dropped. Where two mosaics overlap the stronger wins.
- The colour is `rainColour` in `theme.ts`: the theme's magenta, dimmed by night. The trail of a plane over 30,000 ft is magenta too; its dark edge keeps it readable on the rain (seen 2026-12-25, dark).
- It lies over the hills and under the shoreline, roads, names, planes and ships. On the Ships map with harbour tiles it lies over the tiles, which would cover it, and it turns with the map.
- A new picture after `FRESH_MS` while the page is visible. With no answer, the old one stays until `KEEP_MS`, then goes.
- No key on the map (owner, 2026-12-25: "get rid of the rain and snow legend it's not needed"). `RainKey.svelte` (strengths, radar time, "No rain on US radar", "No rain radar here") was deleted. The button's tooltip names the source: NOAA radar, US only.

## Seen
- 2026-12-25 through `squelch serve` (simulated receiver) in headless Chromium, a real storm over Maine: Airplanes with made-up planes and trails, light and dark; FM at 1400 and 760 px; Ships with the simulator's ships moved there, far out and on harbour tiles.
- Same day: off and on again, the choice kept over a reload, London ("No rain radar here"), and a curl that always fails (no button, no key; both back once curl worked). A picture took 1.5 to 4 s.
- Same day: two mosaics on one map, north of Puerto Rico.
- Same day, closer and wider on Airplanes (light, real showers off Washington) and Ships: rain at 7 px per km still has the shape of showers, gone at 10.1 and 11.6, back on zooming out.
- 2026-12-25, after the key was removed: Ships through `squelch serve` (simulated receiver) in headless Chromium, light: rain drawn, no key, tooltip right. Airplanes and Repeaters only type-checked for this.
- Not seen: the app window (WebKit), a turned Ships map, Repeaters and AM, an Omarchy theme, a refresh after `FRESH_MS`.
