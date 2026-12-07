#!/bin/zsh
# Build the ozo app and swap it into ~/Applications, then relaunch it in the background (open -g, never takes focus).
#   tools/install.sh            Debug (the dev server, hot updates)
#   tools/install.sh --release  Release (the offline build on 47138)
#   tools/install.sh --no-open  build and install only
#   tools/install.sh --island   ozo island, the deserted-island build (Release, Island.xcconfig): the island web build
#                               inside the app, no network; installs as ~/Applications/ozo-island.app next to ozo.
#                               --no-web skips rebuilding the web part (dist/island).
# Every build records its size (tools/build-sizes.ts, `bun run sizes`).
set -eu
cd "${0:A:h}/.."
CONF=Debug; OPEN=1; ISLAND=0; WEB=1
for a in "$@"; do case $a in --release) CONF=Release;; --no-open) OPEN=0;; --island) ISLAND=1; CONF=Release;; --no-web) WEB=0;; esac; done
name=ozo; xc=(); DD=${DD:-${TMPDIR:-/tmp}/ozo-app-build}
if (( ISLAND )); then
  name=ozo-island; xc=(-xcconfig Island.xcconfig); DD=${DD}-island
  (( WEB )) && { print "▸ building the island web build"; (cd ../.. && bun run build:island >/dev/null 2>&1) || { print "✗ bun run build:island failed"; exit 1; }; }
fi
print "▸ building $name ($CONF)"
xcodebuild DEVELOPMENT_TEAM="$(cat "$HOME/.config/ozo/team-id" 2>/dev/null)" -project Ozo.xcodeproj -scheme Ozo $xc -destination 'platform=macOS' -configuration $CONF -derivedDataPath "$DD" build 2>&1 \
  | grep -E "error:|BUILD (SUCCEEDED|FAILED)" | tail -5
app="$DD/Build/Products/$CONF/$name.app"
[[ -d $app ]] || { print "✗ no app built"; exit 1; }
pkill -x $name 2>/dev/null && sleep 0.5 || true
mkdir -p ~/Applications
rm -rf ~/Applications/$name.app && ditto "$app" ~/Applications/$name.app
print "✓ installed ~/Applications/$name.app"
bun ../../tools/build-sizes.ts app mac/$name-$CONF ~/Applications/$name.app 2>/dev/null || true
(( OPEN )) && { open -g ~/Applications/$name.app; print "✓ relaunched in the background"; } || true
