# Guides and the band plan ruler

- `ui/src/guides/<id>.md` + `lib/guide.ts` + `GuideScreen.svelte` — one guide per rail entry (`guideFor`: the EMS bands share `ems`, `adsb`/`acars` share `air`): what it is for, what you hear, how the radio reads it, the band plan, the rules, "Try first".
  - The book glyph beside the top bar's bookmark icon (`?`, Esc) covers `main` under the top bar while the radio plays on (owner's call 2026-11-05 was a ring and a "Back to the radio" tooltip; that text is no longer in `ui/src`, checked 2026-12-17, and the guide is the band bar's About tab, see `navigation.md`; the fuller options are in issue "Band guide: no obvious way back to the radio" (#36)); it follows the rail while open;
  - opening Bookmarks or Recordings closes it.
  - Markdown dialect in `guide.ts` (title, `##` sections flowed into CSS columns, lists, tables, bold/italic/code, links; `![caption](diagram/name)` inlines `guides/diagrams/name.svg`, theme colours via `currentColor` and `--c`; `tune:27.385/lsb` tunes and closes, `band:iss` opens that entry, `https://` goes to `open_link`).
  - `## Heading {ships}` ties a section to a band view: About opened from that view puts those sections right after the lead (issue "Marine guide says nothing about the Ships tab" (#100), owner's pick 2026-12-22). Used by every guide whose band has a tab of its own (issue "Nine guides miss a newer screen or say something false" (#102), 2026-12-22). The FT8 and Repeaters sections are the same text in several guides: change them together.
  - `diagram/plane-marks` is not a file either: `planeMarks` in `lib/planeart.ts`.
  - `diagram/ship-marks` is not a file: `shipMarks` in `lib/shipart.ts` builds it from the drawings the map and list use.
  - `guide.test.ts` holds the rail entry list, renders every guide and checks every diagram is used.
  - Facts fetched 2026-11-05 from eCFR/Cornell 47 CFR Parts 15, 80, 87, 90, 95, 97, ARRL band plans, weather.gov, 14 CFR 91.225;
  - every source named in a guide is a link (owner's rule 2026-11-05), CFR ones to Cornell's LII mirror because eCFR and fcc.gov refuse scripted fetches, so only Cornell's could be checked;
  - repeater offsets (600 kHz, 5 MHz) and marine licensing from the author's own knowledge.
  - Mockup: https://claude.ai/artifact/NyNmbFKfcv9WK5Fkprj4wo.
- `lib/bandplan.ts` + `BandPlanRuler.svelte` — the band plan as a ruler of coloured blocks above the waterfall on `80m`, `40m`, `20m`, `10m`, `6m`, `2m`, `70cm` (`BAND_PLANS`, from the ARRL band plan read 2026-11-06; nested uses folded into the wider one; 80/40/20 m added 2026-11-28: the ARRL lists only a few frequencies there, so the blocks between follow the FCC's CW-and-data / voice split, 47 CFR 97.305(c) and 97.301, read on Cornell's LII; seen on 20 m in the simulator the same day).
  - Hover reads a block (`USE_WORDS`), click tunes its middle (`segmentTarget`); a segment's `mode` feeds `modeAt` after a channel's and before the band's, so a click below 144.3 MHz on 2 m tunes USB.
  - The chevron folds it to a 10 px stripe of the same colours, a click on the stripe or `p` brings it back; `plan.open` in `state.json`.
  - Issue "Band plans drawn beside the waterfall on ham, shortwave and aircraft bands" (#43), mockup https://claude.ai/artifact/GFRJbzEpYaiyM3wnWWVgZc, option 1.
  - Seen 2026-11-06 on the simulator over the inspector (2 m: blocks, labels, tooltip, fold, unfold, `p`); the 10 px stripe itself was built after that look and not yet seen.
  - Shortwave segments on the band strip (option 2) not built.
