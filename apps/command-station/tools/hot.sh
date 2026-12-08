#!/bin/zsh
# starfield hot reload, now a thin wrapper over devhot (~/singularity/quasar/devhot): the steps live in
# starfield.devhot. On a change to the app's Swift, Metal or asset files it rebuilds the Mac app, swaps it into
# ~/Applications and relaunches it in the background (open -g, never takes focus), then builds for iOS and
# installs and relaunches it on every reachable device.
#   tools/hot.sh             watch Mac + phone (one watcher at most: a second run exits)
#   tools/hot.sh --mac       Mac only
#   tools/hot.sh --once      build both once and exit
# DEVICES (or PHONE for one) picks devices; default every reachable one of Antares, Deneb, Lyra, Pollux. Usually started by `devhot up`.
cd "${0:A:h}/.."
DEVHOT=${DEVHOT:-$(command -v devhot || print $HOME/singularity/quasar/devhot/devhot)}
[[ -x $DEVHOT ]] || { print -u2 "hot.sh: devhot not found (expected at ~/singularity/quasar/devhot/devhot, or set DEVHOT)"; exit 1; }
cmd=watch
for a in "$@"; do case $a in --mac) export DEVHOT_NO_DEVICE=1;; --once) cmd=once;; esac; done
exec $DEVHOT $cmd $PWD/starfield.devhot
