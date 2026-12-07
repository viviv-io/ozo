#!/bin/zsh
# The station as a login item (a LaunchAgent with KeepAlive), so it comes back after a crash or a reboot.
#   tools/station-login-item.sh print      # show the plist it would install (nothing changes)
#   tools/station-login-item.sh install    # write ~/Library/LaunchAgents/<label>.plist and load it
#   tools/station-login-item.sh uninstall  # unload and remove it
# Installing changes what runs at login: only on the owner's say-so. Logs go to ozo's ignored data/broadcast folder.
set -e
app=${0:A:h:h}
label=io.viviv.ozo.station
plist=~/Library/LaunchAgents/$label.plist
bun=${BUN:-$(command -v bun)}
[[ -z $bun ]] && { echo "bun not found"; exit 1; }
body() { cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>$bun</string><string>tools/station.ts</string></array>
  <key>WorkingDirectory</key><string>$app</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>StandardOutPath</key><string>$app/data/broadcast/station.log</string>
  <key>StandardErrorPath</key><string>$app/data/broadcast/station.log</string>
</dict></plist>
PLIST
}
case $1 in
  print) body ;;
  install) mkdir -p $app/data/broadcast ~/Library/LaunchAgents; body > $plist; launchctl bootstrap gui/$(id -u) $plist; echo "installed $label" ;;
  uninstall) launchctl bootout gui/$(id -u)/$label 2>/dev/null || true; rm -f $plist; echo "removed $label" ;;
  *) echo "usage: $0 print|install|uninstall"; exit 2 ;;
esac
