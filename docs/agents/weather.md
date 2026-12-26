# Weather on the maps: rain, and airport wind and low cloud

- Issue "Maps: live weather over the ground, with a toggle" (#126). Owner picked option 1, rain radar, 2026-12-25; mockup https://claude.ai/artifact/NpnXGmkoT3U7LbEdBHedBZ. Airport weather (METAR), option 2, picked the same day under the same switch. Satellite clouds hid the map.
- Rain is on the five maps that share `MapGround.svelte`: Airplanes, Ships, Repeaters, FM, AM, and the panels that use the same maps. Not on the FT8, Space station and number stations maps.
- One switch for all weather on all maps (`lib/weather.svelte.ts`, state key `maps.rain`, older than the airports), on at first (owner, 2026-12-25: "just show the weather no matter what"; it was off for some minutes). Off fetches nothing. The button is in `MapZoom.svelte` (`weather`).
- With no network the button and the key are left out (`weather.offered`, owner, 2026-12-25): the browser says offline, or every source the map uses failed with nothing kept from before. It is tried again every minute, and an answer brings them back.
- Rain and airports each follow their own source (`follow` in `lib/weatherfeed.ts`): one that fails takes nothing from the other, and one that answers keeps the button. Radar out of reach (`quiet`) asked nothing, so it is no sign of a network.
- A map closer than `LARGEST_CELL_PX` per km (`tooClose` in `lib/rain.ts`) has no weather at all, no key, and fetches none (owner, 2026-12-25: "zoomed in a lot we should not show the weather overlay"). The radar's squares are about 1 km; the owner's map drew them 33 px wide.
- The limit goes by the size on screen, not by zoom: a tall map keeps rain closer in. The button stays, dimmed, with "Zoom out for weather", so the buttons over it do not move.
- The switch is read when a map asks, not when the module loads: `store.load()` is not done then, and the saved choice was lost (seen 2026-12-25).

## Source (`crates/radio/src/rain.rs`)
- NOAA mosaics over WMS at opengeo.ncep.noaa.gov, layer `<region>_bref_qcd`, no key; capabilities say fees and access constraints "none" (read 2026-12-25).
- `MOSAICS` holds the five regions and their boxes. The boxes are wider than the radars reach, so an empty picture means no rain OR no radar: the key says "No rain on US radar", never "no rain".
- Two requests per mosaic: capabilities for the newest time, then the picture of that time, so the time on the map is the radar's own.
- One mosaic that does not answer fails the whole: its part would look dry.
- Nothing is on disk. The request tells NOAA the area in view, in steps of the grid.
- Rejected: RainViewer (zoom 7 at most, personal and educational use only, their docs 2026-12-25).

## Picture (`lib/rain.ts`, `MapRain.svelte`)
- Pictures stand on the hills' grid (`hillsFor`), so a moving ship or a small drag asks for nothing new.
- `paint` reads dBZ back from NOAA's colours (nearest on its legend, `NOAA`) and draws one colour in the three `STRENGTHS`. Under the first it is noise and is dropped. Where two mosaics overlap the stronger wins.
- The colour is `rainColour` in `theme.ts`: the theme's magenta, dimmed by night. The trail of a plane over 30,000 ft is magenta too; its dark edge keeps it readable on the rain (seen 2026-12-25, dark).
- It lies over the hills and under the shoreline, roads, names, planes and ships. On the Ships map with harbour tiles it lies over the tiles, which would cover it, and it turns with the map.
- A new picture after `FRESH_MS` while the page is visible. With no answer, the old one stays until `KEEP_MS` with its own time, then goes.
- `RainKey.svelte` is in the top left corner: the bottom left has the trail key (Airplanes) and the harbour note (Ships). Under `BESIDE_PX` it goes below the credit. On a turned Ships map it also goes below the direction when the two would touch (2026-12-25).

## Airports (`airweather.rs`, `lib/airweather.ts`, `MapAirWeather.svelte`)
- On Airplanes only (mph, as its list is). Ships had it for part of 2026-12-25; the owner had it taken off ("get rid of those wind indicators"). Do not put it back there.
- Source: aviationweather.gov `/api/data/metar?bbox=S,W,N,E&format=json`, worldwide, no key, 100 requests a minute at most, 204 with an empty body for none (their docs, 2026-12-25). It answers at most about 320 for a wide box and spreads them evenly (measured over the US).
- Any part of a report can be missing, `wdir` can be "VRB", `visib` is a number or text such as "10+". `read` keeps what is there.
- Drawn: an arrow from the airport to where the wind blows TO, the speed (gusts as "15–24"), and "cloud 700 ft" when more than half of the sky is covered at `LOW_CLOUD_FT` or lower, or "fog". The pointer gets the whole report with its time. A wind that varies has no arrow.
- `weatherMarks` picks low cloud first, then the strongest wind, `APART_PX` apart, and drops reports older than `OLD_MS`.
- `weatherLabels` places the words last, after planes, airports and their names, which never move for weather. With no room only the arrow stays. Marks lie under airports and planes.

## Seen
- 2026-12-25 through `squelch serve` (simulated receiver) in headless Chromium, a real storm over Maine: Airplanes with made-up planes and trails, light and dark; FM at 1400 and 760 px; Ships with the simulator's ships moved there, far out and on harbour tiles.
- Same day: off and on again, the choice kept over a reload, London ("No rain radar here"), and a curl that always fails (no button, no key; both back once curl worked). A picture took 1.5 to 4 s.
- Same day: two mosaics on one map, north of Puerto Rico.
- Same day, closer and wider on Airplanes (light, real showers off Washington) and Ships: rain at 7 px per km still has the shape of showers, gone at 10.1 and 11.6, back on zooming out.
- Airports, same day, same way, round Puerto Rico: Airplanes dark, Ships light with rain. With a curl that fails for one source only: radar gone leaves the arrows and the button, airports gone leaves the rain, both gone leaves no button; back by themselves. London: arrows with "No rain radar here"; with the airports failing there, no button and no key.
- Not seen: the app window (WebKit), a turned Ships map (rain or arrows), Repeaters and AM, an Omarchy theme, a refresh after `FRESH_MS`.
