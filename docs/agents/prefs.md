# Config and state files

- `crates/radio/src/prefs.rs` + `ui/src/lib/store.ts` — what the app keeps.
  - Nothing goes in browser storage: WebKit keeps one store per origin, so `./run.sh` and release builds drifted apart (found 2026-11-01).
  - `~/.config/squelch/schedule.toml` (`[[slot]]`, days by name) and `settings.toml` are the user's to edit, version and share: saves go through `toml_edit` so comments stay, unknown keys and bad values are errors, a file that does not parse is shown under Problems and never overwritten, and the 2 s poll emits `schedule` / `settings` on change.
  - `~/.local/state/squelch/state.json` is this machine's memory (`getState` / `setState`, one JSON object, saved 1 s after a change).
  - `main.ts` awaits `store.load()` before mounting, so `App.svelte` reads all of it synchronously.
  - A slot's `id` is the page's own and stays the same across saves (`withIds`) so a form keeps focus; `at` is its place in the file.
  - Verified 2026-11-01 on the release build with the simulator, driven over the WebKit inspector: hand edits appear, UI edits keep comments, a broken file is left alone, `localStorage.length` stays 0.
- User bands file: `~/.config/squelch/bands.toml`, written from defaults on first start.
  - `bands::add_new_defaults` then adds default groups/bands not listed in `~/.local/state/squelch/default_bands_seen` (ids offered before); with no record yet, only whole missing groups. Edits and deletions are kept.
  - `rename_groups` then gives a group still named as an older default (`OLD_GROUP_NAMES`: "Listen", "Ham") the defaults' current name ("Everyday", "Ham radio", 2026-11-05); a group the user renamed stays.
- Theme source: `~/.local/state/omarchy/current/theme/colors.toml`. If it has a `background`, it wins and Settings → Colours only names it (`fromOmarchy`).
  - Without one, `colours` in `settings.toml` picks `LIGHT` or `DARK` in `theme.ts`; missing means the system's choice, followed live.
