# Names, bookmarks, schedule, waking

- Named and bookmarked are the only two ideas for a frequency (model, options and cuts: issue "Bookmarks and favourites overlap", 2026-11-01).
  - Named: what it is for, known to the app: `names` on a band in `default_bands.toml`, name + `mode` (`bands::Name`).
  - A user file without `names` takes them from the defaults by band id (`add_default_names`).
  - Bookmarked: the user saved it (`bookmarks` in the bands file: `name`, `mode`, `notes`; `bands::upsert_bookmark` / `remove_bookmark` edit with `toml_edit`, so comments and layout stay, and `edit_file` writes via a temp file; a bookmark needs a band covering the frequency).
  - Older files listed every shipped frequency as a bookmark with a `fav` star: `split_names` converts them once (marker `~/.local/state/squelch/names_split`), keeping what was starred, noted or renamed.
  - `namedFrequencies` merges both, a bookmark replacing the name under it; labels, snapping and mode read that list, `saved` is bookmarks only.
  - Waterfall: slim one-row cards above the signal (`LANES`), a card meaning tuned, then on air, bookmarked, a built-in name, and an ordinary channel only once zooming fits every one of them; what has no room is a dot (click tunes).
  - Nothing clickable under the waterfall, nothing printed over it.
  - The one bookmark control is the icon beside the top bar's frequency: saves under the name the frequency has, else its number; lit removes.
  - `BookmarksScreen.svelte` (rail entry above the groups, `b`, Esc closes): every bookmark grouped like the rail, typing saves, a frequency tunes and returns to the waterfall, covers `main` without unmounting the waterfall.
  - Rows scale by container query (mode goes first).
  - The note and clock icons light when the row has one and open under the row.
  - Channels panel lights bookmarked channels.
  - Times to tune in (`SlotForm.svelte` under a row, `lib/schedule.ts`, a time belongs to a bookmark by frequency, `slotsAt`; others list at the screen's foot, `schedule.toml`, local time; several `times`, weekday toggles with an optional `week` of the month, or a one-off date; `minutes`, `action`, `go_back`).
  - `action = remind`: the header shows a reminder chip from `LEAD_MS` before a start to `GRACE_MS` after, and the `notify` command runs `notify-send` once per start (best effort).
  - `tune` / `record` (`runPlans` in `App.svelte`, each second): takes the radio for `minutes` with a bar above `main`, no notification, recording starts once status shows the frequency; another plan starting meanwhile shows as a chip.
  - Waking: `wake.rs` writes `nextWake` (`WAKE_LEAD_MS` ahead) to the RTC wake alarm, writable after `squelch --setup-wake` (`wake::setup`: udev rule chowns it to the user, sudo once, password in the terminal; the form shows the command with `$APPIMAGE` or the binary's own path, and `runPlans` retries so it clears by itself; no pkexec: eagle runs no polkit agent, 2026-11-01; systemd's WakeSystem= needs root), and holds `systemd-inhibit` for sleep, idle and the lid switch through `awakeUntil`. All of it needs the app open.
