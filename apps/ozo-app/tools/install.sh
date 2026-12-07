#!/bin/zsh
# Build the ozo app and swap it into ~/Applications, then relaunch it in the background (open -g, never takes focus).
#   tools/install.sh            Debug (the dev server, hot updates)
#   tools/install.sh --release  Release (the offline build on 47138)
#   tools/install.sh --no-open  build and install only
set -eu
cd "${0:A:h}/.."
CONF=Debug; OPEN=1
for a in "$@"; do case $a in --release) CONF=Release;; --no-open) OPEN=0;; esac; done
DD=${DD:-${TMPDIR:-/tmp}/ozo-app-build}
print "▸ building ozo ($CONF)"
xcodebuild DEVELOPMENT_TEAM="$(cat "$HOME/.config/ozo/team-id" 2>/dev/null)" -project Ozo.xcodeproj -scheme Ozo -destination 'platform=macOS' -configuration $CONF -derivedDataPath "$DD" build 2>&1 \
  | grep -E "error:|BUILD (SUCCEEDED|FAILED)" | tail -5
app="$DD/Build/Products/$CONF/ozo.app"
[[ -d $app ]] || { print "✗ no app built"; exit 1; }
was=0; pgrep -x ozo >/dev/null && was=1
pkill -x ozo 2>/dev/null && sleep 0.5 || true
mkdir -p ~/Applications
rm -rf ~/Applications/ozo.app && ditto "$app" ~/Applications/ozo.app
print "✓ installed ~/Applications/ozo.app"
(( OPEN )) && { open -g ~/Applications/ozo.app; print "✓ relaunched in the background"; } || true
