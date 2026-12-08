#!/bin/zsh
# The station in standby, as a login item for an always-on Mac: ozo's server in station mode (no window, loopback) and
# the stream manager (idle: it starts nothing until asked). Nothing goes live from here; going live stays the owner's
# typed `live <build hash>`.
#   tools/station-standby.sh print       # the plist it would install (nothing changes)
#   tools/station-standby.sh install     # write ~/Library/LaunchAgents/<label>.plist and load it (OZO_PROJECT=<dir> to name the project)
#        A second station on a Mac that also runs ozo's dev server gives it its own ports and stream list at install:
#        OZO_PORT=<server> OZO_STREAMS_PORT=<manager> OZO_VIRTUAL_CONFIG=<list file> (written into the plist).
#   tools/station-standby.sh uninstall   # unload it and move the plist to the Trash
#   tools/station-standby.sh run         # what the login item runs (the wrapper below)
# The wrapper: waits longer after each quick crash (5 s doubling to 5 min, reset after 10 minutes up), and rotates its
# log under ~/Library/Logs/ozo-station (5 MB, five kept). KeepAlive brings it back after any exit.
set -e
app=${0:A:h:h}
self=${0:A}   # inside a function zsh sets $0 to the function's name, so keep the script's path here
label=io.viviv.ozo.station-standby
plist=~/Library/LaunchAgents/$label.plist
logs=~/Library/Logs/ozo-station
bun=${BUN:-$(command -v bun)}
# OZO_PROJECT at install goes into the plist, for a checkout that doesn't sit in its project's Tools/ folder
project=${OZO_PROJECT:+"<key>OZO_PROJECT</key><string>${OZO_PROJECT:A}</string>"}
ports=${OZO_PORT:+"<key>OZO_PORT</key><string>$OZO_PORT</string>"}${OZO_STREAMS_PORT:+"<key>OZO_STREAMS_PORT</key><string>$OZO_STREAMS_PORT</string>"}${OZO_VIRTUAL_CONFIG:+"<key>OZO_VIRTUAL_CONFIG</key><string>${OZO_VIRTUAL_CONFIG:A}</string>"}
[[ -z $bun ]] && { echo "bun not found"; exit 1; }

body() { cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$self</string><string>run</string></array>
  <key>WorkingDirectory</key><string>$app</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>Nice</key><integer>0</integer>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${bun:h}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>$project$ports</dict>
  <key>StandardOutPath</key><string>$logs/launchd.log</string>
  <key>StandardErrorPath</key><string>$logs/launchd.log</string>
</dict></plist>
PLIST
}

# append stdin to $logs/station.log, rotating at 5 MB (station.log.1 … .5)
rotlog() {
  local f=$logs/station.log n=0 line
  while IFS= read -r line; do
    print -r -- "$(date '+%F %T') $line" >> $f
    if (( ++n % 200 == 0 )) && (( $(stat -f %z $f) > 5000000 )); then
      for i in 4 3 2 1; do [[ -f $f.$i ]] && mv -f $f.$i $f.$((i+1)); done
      mv -f $f $f.1
    fi
  done
}

run() {
  mkdir -p $logs; cd $app
  local state=$logs/.crashes count=0 last=0 now=$(date +%s)
  [[ -f $state ]] && read count last < $state
  # a crash within 10 minutes of the last start counts; a longer run resets the back-off
  if (( now - last < 600 )); then count=$(( count + 1 )); else count=0; fi   # not (( count++ )): it is "false" at 0, and set -e would exit
  print "$count $now" > $state
  if (( count > 0 )); then local wait=$(( 5 * 2 ** (count - 1) )); (( wait > 300 )) && wait=300; print "standby: quick restart #$count, waiting ${wait} s" | rotlog; sleep $wait; fi
  print "standby: starting (build $(git rev-parse --short=10 HEAD))" | rotlog
  {
    $bun tools/station.ts --no-browser &
    local server=$!
    $bun station-virtual/run.ts serve ${OZO_STREAMS_PORT:+--port $OZO_STREAMS_PORT} &
    local manager=$!
    trap 'kill $server $manager 2>/dev/null' TERM INT
    # either one ending ends both, so launchd restarts the pair
    while kill -0 $server 2>/dev/null && kill -0 $manager 2>/dev/null; do sleep 5; done
    kill $server $manager 2>/dev/null; wait
    print "standby: stopped"
  } 2>&1 | rotlog
  exit 1
}

case $1 in
  print) body ;;
  run) run ;;
  install) mkdir -p $logs ~/Library/LaunchAgents; body > $plist; launchctl bootstrap gui/$(id -u) $plist; echo "installed $label (standby; logs in ~/Library/Logs/ozo-station)" ;;
  uninstall) launchctl bootout gui/$(id -u)/$label 2>/dev/null || true; [[ -f $plist ]] && mv $plist ~/.Trash/; echo "removed $label (plist in the Trash)" ;;
  *) echo "usage: $0 print|install|uninstall|run"; exit 2 ;;
esac
