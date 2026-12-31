#!/usr/bin/env bash
# Start Squelch: release build, rebuilt when a source file has changed.
# `./run.sh --help` lists the ways to start it.
set -euo pipefail
cd "$(dirname "$0")"

usage() {
  command cat <<'EOF'
./run.sh               start Squelch with the dongle
./run.sh demo          made-up planes, ships and calls, no dongle needed (`sim` is the same)

./run.sh dev           for changing the code: edits show at once, uses far more CPU
                       (shows the demo by itself when it cannot open a dongle)
./run.sh dev demo      the same, always the demo

./run.sh serve         use this computer's radio from a browser elsewhere
./run.sh demo serve    the same, with the demo
./run.sh serve --help  its options: port, pairing code, start with the computer

./run.sh --help        this list

Rebuilds by itself when the code has changed. The first build takes minutes.
In demo mode the top bar says "Demo" and the place.
EOF
}
for a in "$@"; do
  case "$a" in
    serve) break ;; # it has its own --help
    -h | --help | help) usage; exit ;;
  esac
done

dev=
if [ "${1:-}" = dev ]; then
  dev=1
  shift
fi

if [ "${1:-}" = demo ] || [ "${1:-}" = sim ]; then
  export SQUELCH_SIM=1
  shift
elif pgrep -x 'gqrx|sdrpp|SDR\+\+' >/dev/null; then
  echo "Another SDR program holds the dongle. Close it first." >&2
  exit 1
fi

case "${1:-}" in
  '' | serve | -*) ;;
  *) echo "Unknown: $1" >&2; usage >&2; exit 2 ;;
esac

[ -d node_modules ] || pnpm install
[ -z "$dev" ] || exec pnpm tauri dev --features demo

bin=target/release/squelch
if [ ! -x "$bin" ] || [ -n "$(find crates src-tauri ui/src ui/index.html Cargo.lock -type f -newer "$bin" -not -path 'src-tauri/target/*' -not -path 'src-tauri/gen/*' -print -quit)" ]; then
  pnpm build
  # the page is embedded by the shell's build script, which does not see it change
  touch src-tauri/build.rs
  cargo build --release -p squelch --features tauri/custom-protocol,demo
fi
exec "$bin" "$@"
