# Navigation

- Navigation (overhaul 2026-12-13, owner: "the layout on the left is bad, the settings screen is bad, getting around is lame").
  - Rail (`BandRail.svelte`, `lib/nav.ts`): no find field (removed 2026-12-13, owner: nothing to type in it), folding groups with counts, rows of icon + name + a plain purpose line (`bandBlurb`), ham bands lowest first (`railGroups`), key numbers only in tooltips.
  - The top row is the narrow/widen toggle, then Bookmarks, Recordings and Settings as icon buttons (counts in tooltips, red dot on the gear for a problem); narrow, they stack in a column.
  - The toggle sits 14 px from the left edge in both widths, so one spot opens and closes the rail (owner, 2026-12-13).
  - Bands the antenna can't hear (`antennaMissing`) follow `unheard` in `settings.toml` (Settings → Band list, shown unless the antenna is `both`): `fold` (default) moves them into one closed group at the end, "Needs a long wire" / "Needs a whip", `show` dims them in place, `hide` drops them with a "N hidden for this antenna" line, and typing a frequency still tunes them;
  - the current band always stays in its group (`splitUnheard`).
  - Before 2026-12-13 every such row wore a grey `wire`/`whip` tag (issue "Band list: antenna tag, fold or hide unhearable bands, and where Yours lives" (#67), mockup https://claude.ai/artifact/HpxZBTphvCrvCpGmBH4ugS, option 1).
  - Seen 2026-12-13 in the simulator on macOS with antenna `vhf`: fold, show, hide and the Settings choice; the narrow rail not yet seen.
  - Band bar under the top bar: icon, name, purpose, and tabs for the band's views (`bandViews`: Map on air, Towers on EMS, Repeaters with a reach, FT8 map when the band names a dial, always Radio, About when it has a guide), remembered per rail entry in `state.json` `view`; a view needing a location opens Settings; FT8 map tunes the first dial.
  - No screen opens by itself and the corner "See the radio"/"Back to …" chips are gone.
  - `v` steps the views; Esc steps back (closes Yours screens, then Radio → the band's home view).
  - Settings is a page over `main`, not a drawer. Since 2026-12-25 (issue "Settings page: group the settings and lay them out as rows" (#112), mockup https://claude.ai/artifact/3UUJUT4q1gC534ZvHXQPnv, option 1):
    - Two columns, one when narrow. Left, what you set up once: Location, Radio and antenna. Right: Band list, Look, Downloads for offline use. Under both, full width: Keys, Files you can edit.
    - A setting is one `.setrow`: name and one short line on the left, control on the right, the longer explanation in the tooltip. `SavedList.svelte` draws the same row for a download.
    - Every setting shows without scrolling at 1280x800; a new one goes in an existing group.
    - Seen 2026-12-25 on the simulator's served page in headless Chromium: light 1280x800, dark 1600x1000, light 700x800; bad location, antenna, hide, quiet bands and colours changed. Seen the same day in the macOS window, simulator, dark, with two radios in the list. Not seen: a saved download, Omarchy, below 24 MHz.
  - Checked 2026-12-13 in the simulator on macOS (FM, Airplanes, EMS Towers/Radio/Esc, Settings).
