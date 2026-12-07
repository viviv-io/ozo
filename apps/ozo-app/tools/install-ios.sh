#!/bin/zsh
# Build ozo for iPhone and iPad and install it on devices, then relaunch it there (silent: the page is muted).
#   tools/install-ios.sh                       Debug on every device below (the Mac's dev server over the tailnet)
#   tools/install-ios.sh --release             Release (the Mac's offline build, 47138, over the tailnet)
#   tools/install-ios.sh --device Antares      one device (repeat --device for more)
#   tools/install-ios.sh --no-launch           install only
# The Mac's tailnet name comes from `tailscale status` at install time and is handed to the app at launch
# (-ozoHost), which keeps it; it is never written in the repo. Launches pass -ozoMuted YES and -ozoProbe YES, so a
# launch from here never makes a sound and (Debug) leaves Library/Logs/ozo/probe.log and a snapshot in the container.
set -u
cd "${0:A:h}/.."
CONF=Debug; LAUNCH=1; QUIET=0; devices=(); DD=${TMPDIR:-/tmp}/ozo-app-build-ios
while (( $# )); do
  case $1 in
    --release) CONF=Release;; --no-launch) LAUNCH=0;; --quiet) QUIET=1;;
    --device) devices+=$2; shift;; --dd) DD=$2; shift;;
  esac; shift
done
(( ${#devices} )) || devices=(Antares Electra Lyra Pollux)
say() { (( QUIET )) || print -- "$@"; }
mkdir -p $DD
say "▸ building ozo for iOS ($CONF)"
nice -n 10 xcodebuild DEVELOPMENT_TEAM="$(cat "$HOME/.config/ozo/team-id" 2>/dev/null)" -project Ozo.xcodeproj -scheme Ozo -destination 'generic/platform=iOS' -configuration $CONF \
  -derivedDataPath "$DD" -allowProvisioningUpdates build >$DD/ios-build.log 2>&1 \
  || { print "✗ build failed ($DD/ios-build.log)"; grep -E "error:" $DD/ios-build.log | tail -3; exit 1; }
ipa=$(ls -d "$DD"/Build/Products/$CONF-iphoneos/ozo.app 2>/dev/null)
[[ -n $ipa ]] || { print "✗ no app built"; exit 1; }
host=$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null)
fail=0
for d in $devices; do
  if ! xcrun devicectl device install app --device "$d" "$ipa" >/dev/null 2>&1; then print "✗ $d: install failed (unlocked and nearby?)"; fail=1; continue; fi
  if (( LAUNCH )); then
    args=(-ozoMuted YES -ozoProbe YES); [[ -n $host ]] && args+=(-ozoHost $host)
    xcrun devicectl device process launch --device "$d" --terminate-existing io.viviv.ozo -- $args >/dev/null 2>&1 \
      && say "✓ $d: installed and launched" || { print "✗ $d: installed, launch failed"; fail=1; }
  else say "✓ $d: installed"; fi
done
exit $fail
