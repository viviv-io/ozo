#!/bin/zsh
# Quick capture of one screen plus an audio device, into a LOCAL FILE ONLY.
# It never goes live (6 Dec 2026, stream privacy proof): screen capture can show the desktop, notifications and other
# apps, so it is kept off every platform. Going live is the virtual station's job (station-virtual/: a headless page,
# no screen). twitch and youtube are refused below.
# Usage: quick-live.sh test [screen=macbook] [audio=0]
#   screen is macbook (the MacBook's own display, the default) or 1, 2, 3 (your displays, main first);
#   audio is an ffmpeg avfoundation audio index
#   (ffmpeg -f avfoundation -list_devices true -i "").
#   audio 0 = BlackHole 2ch: route the Mac's output there (a Multi-Output Device keeps your speakers too).
#   CROP=top sends only the top 16:9 of the screen (put the broadcast window there); CROP=w:h:x:y any
#   rectangle in screen pixels; CROP=starfield-dashboard crops to the Starfield/command window bounds
#   only (region capture, never full display). Without CROP the file has the whole screen.
# The key is read from the Keychain (ozo-twitch-stream-key / ozo-youtube-stream-key) and never printed.
set -e
dest=${1:-test}; screen=${2:-macbook}; audio=${3:-0}
[[ $dest == test ]] || { echo "quick-live never goes live: it captures a screen. Use the virtual station (bun station-virtual/run.ts, or the Streams page). Nothing was sent."; exit 1; }
if [[ $screen == macbook ]]; then
  # The built-in display is "Color LCD"; screens are listed in the same order ffmpeg numbers them.
  screen=$(system_profiler SPDisplaysDataType 2>/dev/null | awk '/^        [^ ].*:$/{n++} /^        Color LCD:$/{print n; exit}')
  [[ -n $screen ]] || { echo "No MacBook display found (lid closed?). Give a screen number instead."; exit 1; }
fi
first=$(ffmpeg -hide_banner -f avfoundation -list_devices true -i "" 2>&1 | sed -n 's/.*\[\([0-9]*\)\] Capture screen 0.*/\1/p')
[[ -n $first ]] || { echo "no screen to capture (Screen Recording permission?)"; exit 1; }
vindex=$(( first + screen - 1 ))
case $dest in
  test) live=0; mkdir -p "$HOME/Movies/ozo-tests"; url="$HOME/Movies/ozo-tests/test-$(date +%H%M%S).flv" ;;
  *) echo "twitch, youtube or test"; exit 1 ;;
esac
crop=""
case ${CROP:-} in
  "") ;;
  top) crop="crop=iw:iw*9/16:0:0," ;;
  starfield-dashboard)
    # Window-bounds region only (not full display). Names match Starfield / command.html.
    bounds=$(osascript <<'APPLESCRIPT' 2>/dev/null
tell application "System Events"
  set candidates to every process whose background only is false
  repeat with p in candidates
    set pn to name of p as text
    if pn is "Starfield" or pn is "starfield" or pn contains "Brave" or pn contains "Chrome" or pn contains "Vivaldi" then
      try
        repeat with w in windows of p
          set wt to name of w as text
          if wt contains "starfield" or wt contains "command" or wt contains "Dashboard" or wt contains "Streams" then
            set {x, y} to position of w
            set {ww, hh} to size of w
            if ww > 200 and hh > 200 then
              return (x as text) & ":" & (y as text) & ":" & (ww as text) & ":" & (hh as text)
            end if
          end if
        end repeat
      end try
    end if
  end repeat
end tell
return ""
APPLESCRIPT
)
    [[ -n $bounds ]] || { echo "CROP=starfield-dashboard: no Starfield/command window found (open command.html first)"; exit 1; }
    IFS=: read -r wx wy ww wh <<< "$bounds"
    # ffmpeg crop=w:h:x:y — clamp to screen origin
    (( wx < 0 )) && { ww=$((ww + wx)); wx=0; }
    (( wy < 0 )) && { wh=$((wh + wy)); wy=0; }
    (( ww < 64 || wh < 64 )) && { echo "CROP=starfield-dashboard: window region too small"; exit 1; }
    crop="crop=${ww}:${wh}:${wx}:${wy},"
    echo "Starfield dashboard region ${ww}x${wh}+${wx}+${wy} (window bounds only)."
    ;;
  *:*:*:*) crop="crop=${CROP}," ;;
  *) echo "CROP is top, starfield-dashboard, or w:h:x:y"; exit 1 ;;
esac
vf="${crop}scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x05050a,fps=30"

echo "Recording screen $screen + audio $audio to a local file ($url). Press q to stop."
exec ffmpeg -hide_banner -loglevel warning -stats \
  -f avfoundation -capture_cursor 0 -framerate 30 -pixel_format nv12 -i "$vindex:$audio" \
  -vf "$vf" \
  -c:v h264_videotoolbox -b:v 6000k -maxrate 6000k -bufsize 12000k -g 60 -realtime 1 -pix_fmt yuv420p \
  -c:a aac -b:a 160k -ar 48000 -ac 2 \
  -f flv "$url"
