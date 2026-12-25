# macOS

- Builds and runs from source on Apple silicon (`brew install libusb opus fftw`).
  - OS splits are `cfg!(target_os = "macos")`: `build.rs` adds Homebrew lib dirs and builds librtlsdr from `crates/radio/librtlsdr/` (why: `dongle.md`); Linux links the system's;
  - `native.rs` names `.dylib` candidates (Homebrew prefixes, then `~/.local/lib`) for every dlopen (opus, mbe, nrsc5);
  - `notify` uses `osascript`, `open_link` uses `open`;
  - `wake::hold` runs `caffeinate -i -s -t`;
  - `set_wake` with a time and `--setup-wake` return "not built for macOS" (wake from sleep: issue "Run Squelch on macOS" #48).
  - `dirs::state_dir()` is None on macOS, so state falls back to `data_local_dir` (`~/Library/Application Support/squelch/`, same as `config_dir`).
  - Theme: no Omarchy file, so `LIGHT` or `DARK` in `ui/src/lib/theme.ts`, by the `colours` setting or the system; the title bar follows (`setTheme`).
- Verified 2026-12-12 on an M-series Mac: release build in the simulator (waterfall, cards, rail), `records_a_tone` (Opus via Homebrew dylib), 225/226 engine tests, 373 UI tests. Real dongle on macOS confirmed working by the owner 2026-12-12.
- Release: `scripts/release-macos.sh` on an Apple-silicon Mac with `brew install libusb opus fftw` → `target/release/bundle/Squelch-<version>-arm64.dmg`.
  - `tauri.macos.conf.json` (merged over `tauri.conf.json`, arrays replaced) sets `bundle.targets` to `app`; the script copies Homebrew's libusb, fftw and libopus into `Contents/Frameworks`, rewrites install names to `@rpath`/`@loader_path`, ad-hoc signs (`codesign -s -`) and builds the dmg with `hdiutil`.
  - It fails if anything still points at Homebrew.
  - Unsigned: users click Open Anyway in Privacy & Security once per download (macOS 15+ removed right-click → Open).
  - Linux AppImage for the same release is built on eagle (`pnpm tauri build --bundles appimage`).
  - `dmr::tests::a_call_with_a_header_is_read_played_and_ended` fails on macOS with or without the port (calls frames 0, expected 18); not checked on Linux.
