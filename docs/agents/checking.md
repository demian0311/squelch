# Building, running and checking the app

- App: `./run.sh` (release build, rebuilt when a source file is newer than it; installs deps if missing, refuses while gqrx/SDR++ runs).
  - `./run.sh sim` sets `SQUELCH_SIM=1` for the simulated receiver, with demo data on every screen (`demo.md`).
  - `./run.sh dev [sim]` is `pnpm tauri dev`: hot reload at several times the CPU, so judge no cost by it.
- Release binary that serves the built page: `pnpm build && touch src-tauri/build.rs && cargo build --release -p squelch --features tauri/custom-protocol` (or `pnpm tauri build`). A plain `cargo build --release` loads the dev URL and shows a blank window.
- UI tests / types: `pnpm test`, `pnpm check`. Vitest keeps transformed modules in `node_modules/.vitest-cache` keyed by content, so a module whose `import.meta.glob` should see files added later still reads the old list (2026-11-05: 0 guides): `rm -rf node_modules/.vitest-cache`.
- Drive the running page: start the app with `WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:9333`, then `node ui/scripts/drive.mjs '<js expression>'` prints its value (synchronous expressions only) and `node ui/scripts/snap.mjs out.png` saves a picture of the page over the same socket (the page paints itself, so the window may sit on another workspace; `grim` captures the user's screen, whatever is on it: 2026-11-06 it caught their browser).
  - A second instance for checking runs beside the user's with `SQUELCH_SIM=1` (no dongle).
  - Hyprland 0.56 takes Lua dispatchers: `hyprctl dispatch 'hl.dsp.window.float({window="pid:N"})'`, `…resize({window="pid:N", exact=true, x=1180, y=760})`, `…move({window="pid:N", x=40, y=50})`; then `grim -g "40,50 1181x760" out.png`.
- Checking on macOS (2026-12-13): run the second instance with `HOME=<scratch dir>` holding a copy of `~/Library/Application Support/squelch`, so it never writes the owner's `state.json`.
  - Send keys with `CGEvent.postToPid` and capture with `screencapture -l <window id>`: neither needs focus.
  - A posted key was lost twice until key down and key up were 80 ms apart, from a `CGEventSource(stateID: .hidSystemState)` (2026-12-25; which of the two mattered was not tested).
  - Buttons can be pressed without mouse or focus through the accessibility API (2026-12-25): walk `AXUIElementCreateApplication(pid)` to an `AXButton`, `AXUIElementPerformAction(…, "AXPress")`. The page's tree appears on the second look, after `AXManualAccessibility` is set.
  - Never `osascript` keystrokes or posted mouse clicks while the owner is at the machine: on 2026-12-13 "t14.074" + Return went to whatever window was in front.
  - The app always opens on FM; `t`, the MHz, Return tunes.
- Serve: `./run.sh [sim] serve [--port N]`.
  - Work on the page with another computer's radio: `SQUELCH_RADIO=anchor:7355 pnpm dev` (5174 is also diagrammo-app's `dev:web:test` port; `pnpm dev --port 5191` moves it).
  - Kill only a PID you started: a `pkill` on vite stopped another project's server 2026-12-16.
- `cargo build` while `pnpm tauri dev` is rebuilding corrupts the shell crate's link (undefined hidden symbol): stop dev, `cargo clean -p squelch`, rebuild. If that still fails (2026-11-01: it did, after a clean of the shell crate alone), `cargo clean --profile dev`; the rebuild took 9 min on eagle.
