#!/bin/zsh
# Build ozo for iPhone and iPad and install it on devices, then relaunch it there (silent: the page is muted).
#   tools/install-ios.sh                       Debug on every device below (the Mac's dev server over the tailnet)
#   tools/install-ios.sh --release             Release (the Mac's offline build, 47138, over the tailnet)
#   tools/install-ios.sh --device Antares      one device (repeat --device for more)
#   tools/install-ios.sh --no-launch           install only
#   tools/install-ios.sh --island              ozo island (Release, Island.xcconfig, io.viviv.ozo.island): the island web
#                                              build inside the app, no Mac and no network; installs next to ozo.
#                                              --no-web skips rebuilding dist/island.
#   tools/install-ios.sh --dev                 ozo Dev (Debug, Dev.xcconfig, io.viviv.ozo.dev): the dev server's pair
#                                              (5857, 47147) from the dev checkout; installs next to ozo.
# Every build bakes the checkout's branch and commit in for the stamp (VIVIV_BRANCH, VIVIV_COMMIT).
# The Mac's tailnet name comes from `tailscale status` at install time and is handed to the app at launch
# (-ozoHost), which keeps it; it is never written in the repo. Launches pass -ozoMuted YES and -ozoProbe YES, so a
# launch from here never makes a sound and (Debug) leaves Library/Logs/ozo/probe.log and a snapshot in the container.
set -u
cd "${0:A:h}/.."
CONF=Debug; LAUNCH=1; QUIET=0; devices=(); DD=${TMPDIR:-/tmp}/ozo-app-build-ios; ISLAND=0; WEB=1; DEV=0
while (( $# )); do
  case $1 in
    --release) CONF=Release;; --no-launch) LAUNCH=0;; --quiet) QUIET=1;; --island) ISLAND=1; CONF=Release;; --dev) DEV=1;; --no-web) WEB=0;;
    --device) devices+=$2; shift;; --dd) DD=$2; shift;;
  esac; shift
done
(( ${#devices} )) || devices=(Antares Deneb Lyra Pollux)
say() { (( QUIET )) || print -- "$@"; }
name=ozo; bundle=io.viviv.ozo; xc=()
if (( ISLAND )); then
  name=ozo-island; bundle=io.viviv.ozo.island; xc=(-xcconfig Island.xcconfig); DD=${DD}-island
  (( WEB )) && { say "▸ building the island web build"; (cd ../.. && bun run build:island >/dev/null 2>&1) || { print "✗ bun run build:island failed"; exit 1; }; }
fi
if (( DEV )); then name="ozo Dev"; bundle=io.viviv.ozo.dev; xc=(-xcconfig Dev.xcconfig); fi
mkdir -p $DD
say "▸ building $name for iOS ($CONF)"
nice -n 10 xcodebuild DEVELOPMENT_TEAM="$(cat "$HOME/.config/ozo/team-id" 2>/dev/null)" -project Ozo.xcodeproj -scheme Ozo $xc -destination 'generic/platform=iOS' -configuration $CONF \
  -derivedDataPath "$DD" -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  VIVIV_BRANCH="$(git branch --show-current)" VIVIV_COMMIT="$(git rev-parse --short=9 HEAD)" build >$DD/ios-build.log 2>&1 \
  || { print "✗ build failed ($DD/ios-build.log)"; grep -E "error:" $DD/ios-build.log | tail -3; exit 1; }
ipa=$(ls -d "$DD"/Build/Products/$CONF-iphoneos/$name.app 2>/dev/null)
[[ -n $ipa ]] || { print "✗ no app built"; exit 1; }
bun ../../tools/build-sizes.ts app ios/$name-$CONF "$ipa" >/dev/null 2>&1 || true
host=$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null)
fail=0
for d in $devices; do
  if ! xcrun devicectl device install app --device "$d" "$ipa" >/dev/null 2>&1; then print "✗ $d: install failed (unlocked and nearby?)"; fail=1; continue; fi
  if (( LAUNCH )); then
    args=(-ozoMuted YES -ozoProbe YES); [[ -n $host ]] && (( ! ISLAND )) && args+=(-ozoHost $host)
    xcrun devicectl device process launch --device "$d" --terminate-existing $bundle -- $args >/dev/null 2>&1 \
      && say "✓ $d: installed and launched" || { print "✗ $d: installed, launch failed"; fail=1; }
  else say "✓ $d: installed"; fi
done
exit $fail
