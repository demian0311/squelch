# Navigation

- Navigation (overhaul 2026-12-13, owner: "the layout on the left is bad, the settings screen is bad, getting around is lame").
  - Rail (`BandRail.svelte`, `lib/nav.ts`): no find field (removed 2026-12-13, owner: nothing to type in it), folding groups with counts, rows of icon + name + a plain purpose line (`bandBlurb`), ham bands lowest first (`railGroups`), key numbers only in tooltips.
  - The top row is the narrow/widen toggle, then Bookmarks, Recordings and Settings as icon buttons (counts in tooltips, red dot on the gear for a problem); narrow, they stack in a column.
  - The toggle sits 14 px from the left edge in both widths, so one spot opens and closes the rail (owner, 2026-12-13).
  - Bands the antenna can't hear (`antennaMissing`) follow `unheard` in `settings.toml` (Settings → Antenna, shown unless the antenna is `both`): `fold` (default) moves them into one closed group at the end, "Needs a long wire" / "Needs a whip", `show` dims them in place, `hide` drops them with a "N hidden for this antenna" line, and typing a frequency still tunes them;
  - the current band always stays in its group (`splitUnheard`).
  - Before 2026-12-13 every such row wore a grey `wire`/`whip` tag (issue "Band list: antenna tag, fold or hide unhearable bands, and where Yours lives" (#67), mockup https://claude.ai/artifact/HpxZBTphvCrvCpGmBH4ugS, option 1).
  - Seen 2026-12-13 in the simulator on macOS with antenna `vhf`: fold, show, hide and the Settings choice; the narrow rail not yet seen.
  - Band bar under the top bar: icon, name, purpose, and tabs for the band's views (`bandViews`: Map on air, Towers on EMS, Repeaters with a reach, FT8 map when the band names a dial, always Radio, About when it has a guide), remembered per rail entry in `state.json` `view`; a view needing a location opens Settings; FT8 map tunes the first dial.
  - No screen opens by itself and the corner "See the radio"/"Back to …" chips are gone.
  - `v` steps the views; Esc steps back (closes Yours screens, then Radio → the band's home view).
  - Settings is a page over `main` (cards: Where you are, Antenna, Receiver, Band list, Your files, Keys), not a drawer.
  - Checked 2026-12-13 in the simulator on macOS (FM, Airplanes, EMS Towers/Radio/Esc, Settings).
