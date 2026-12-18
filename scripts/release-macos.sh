#!/usr/bin/env bash
# Build Squelch.app and an unsigned Squelch-<version>-arm64.dmg on an Apple-silicon Mac.
# librtlsdr, libusb, fftw and opus come from Homebrew (`brew install librtlsdr opus fftw`) and are copied into the app,
# so users need no Homebrew. Ad-hoc signed only: users allow it once in Privacy & Security.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' src-tauri/tauri.conf.json)
[ -d node_modules ] || pnpm install --frozen-lockfile
pnpm tauri build --bundles app

app=target/release/bundle/macos/Squelch.app
bin=$app/Contents/MacOS/squelch
fw=$app/Contents/Frameworks
mkdir -p "$fw"

# Copy every Homebrew dylib the binary reaches, then point each reference inside the app.
copy() {
  local dep=$1 name d
  name=$(basename "$dep")
  [ -e "$fw/$name" ] && return
  cp -L "$dep" "$fw/$name"
  chmod u+w "$fw/$name"
  install_name_tool -id "@rpath/$name" "$fw/$name"
  for d in $(otool -L "$dep" | awk 'NR>1 {print $1}' | grep -E '^/(opt/homebrew|usr/local)/'); do
    copy "$d"
    install_name_tool -change "$d" "@loader_path/$(basename "$d")" "$fw/$name"
  done
}
for d in $(otool -L "$bin" | awk 'NR>1 {print $1}' | grep -E '^/(opt/homebrew|usr/local)/'); do
  copy "$d"
  install_name_tool -change "$d" "@rpath/$(basename "$d")" "$bin"
done
# Opus is opened at run time (native.rs looks in Contents/Frameworks first), so copy it by name.
opus=$(brew --prefix opus)/lib/libopus.dylib
copy "$(readlink -f "$opus")"
mv "$fw/$(basename "$(readlink -f "$opus")")" "$fw/libopus.dylib"
install_name_tool -id @rpath/libopus.dylib "$fw/libopus.dylib"
install_name_tool -add_rpath @executable_path/../Frameworks "$bin" 2>/dev/null || true

# Nothing in the app may still point at Homebrew.
if otool -L "$bin" "$fw"/*.dylib | grep -E '^\s+/(opt/homebrew|usr/local)/'; then
  echo "still linked to Homebrew" >&2
  exit 1
fi

codesign --force -s - "$fw"/*.dylib
codesign --force -s - "$app"

dmg=target/release/bundle/Squelch-$version-arm64.dmg
stage=$(mktemp -d)
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
rm -f "$dmg"
hdiutil create -volname Squelch -srcfolder "$stage" -ov -format UDZO "$dmg" >/dev/null
rm -rf "$stage"
echo "$dmg"
