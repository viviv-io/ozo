#!/bin/zsh
# Which ozo checkout an always-on station Mac runs (its standby login item, tools/station-standby.sh), and moving it.
# starfield's Station source page (modules/station-source) sends this script over ssh (`ssh <host> /bin/zsh -s -- …`),
# so it needs nothing installed on the station Mac first; it also runs there by hand.
#   station-source.sh status  TARGET                  where the login item runs, both builds, the streams (key=value lines)
#   station-source.sh prepare TARGET ORIGIN           clone or update ozo and its four linked packages beside TARGET at
#                                                     origin/main, install, link, build dist/station. Nothing restarts.
#                                                     ORIGIN is a git base (git@host:owner) or a folder of <repo>.bundle
#                                                     files (sent from another Mac, for a station Mac with no git login).
#   station-source.sh switch  TARGET [PROJECT]        move the login item to TARGET (prepared, same build) and start it
#   station-source.sh back                            move it back to the checkout it ran before the last switch
#   station-source.sh restart                         restart the login item where it is
# switch, back and restart stop the stream manager, so every running stream stops; a live stream comes back only when
# the owner goes live again (`live <build hash>`, core/gate.ts). Nothing here goes live.
set -e
export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:/usr/bin:/bin
label=io.viviv.ozo.station-standby
plist=~/Library/LaunchAgents/$label.plist
logs=~/Library/Logs/ozo-station
ready=$logs/.source-ready        # "<dir> <hash>" after a prepare
previous=$logs/.source-previous  # the dir the login item ran before the last switch
packages=(maia-ui holo-arsenal theory push-mapper)
mkdir -p $logs

fail() { print -r -- "error=$*"; exit 1; }
running() { [[ -f $plist ]] && plutil -extract WorkingDirectory raw $plist 2>/dev/null || true; }
# a checkout's build (one inside a bigger repo's folder counts: the standby logs the same); own() only for its own repo
hash() { [[ -n $1 && -d $1 ]] && git -C $1 rev-parse --short=10 HEAD 2>/dev/null || true; }
own() { [[ -n $1 && -d $1/.git ]] && hash $1 || true; }
expand() { local d=$1; [[ $d == '~'* ]] && d=$HOME${d#\~}; print -r -- ${d:A}; }

status() {
  local target=$(expand $1) run=$(running)
  print -r -- "running_dir=$run"
  print -r -- "running_hash=$(hash $run)"
  print -r -- "loaded=$(launchctl print gui/$(id -u)/$label >/dev/null 2>&1 && print 1 || print 0)"
  print -r -- "target_dir=$target"
  print -r -- "target_hash=$(own $target)"
  print -r -- "target_main=$([[ -d $target/.git ]] && git -C $target rev-parse --short=10 origin/main 2>/dev/null || true)"
  print -r -- "ready=$(cat $ready 2>/dev/null || true)"
  print -r -- "previous=$(cat $previous 2>/dev/null || true)"
  print -r -- "streams=$(curl -s -m 3 127.0.0.1:5849/streams | tr -d '\n' || true)"
}

prepare() {
  local target=$(expand $1) origin=$2
  [[ -n $origin ]] || fail "say where the repos come from (a git base such as git@github.com:<owner>)"
  [[ $target == "$(running)" ]] && fail "the station runs from $target now; prepare another checkout"
  command -v bun >/dev/null || fail "bun not found on the station Mac"
  local parent=${target:h} r d bundles=""
  [[ -d $(expand $origin) ]] && bundles=$(expand $origin)
  mkdir -p $parent
  for r in ozo $packages; do
    d=$parent/$r; [[ $r == ozo ]] && d=$target
    if [[ -n $bundles ]]; then
      [[ -f $bundles/$r.bundle ]] || fail "no $r.bundle in $bundles"
      [[ -d $d/.git ]] || { print "step=clone $r"; git init -q $d; }
      git -C $d fetch -q $bundles/$r.bundle +refs/remotes/origin/main:refs/remotes/origin/main
    else
      [[ -d $d/.git ]] || { print "step=clone $r"; git clone -q $origin/$r.git $d; }
      git -C $d fetch -q origin
    fi
    [[ -z $(git -C $d status --porcelain --untracked-files=no) ]] || fail "$d has local changes; nothing was changed"
    git -C $d checkout -q -B main origin/main
  done
  for r in $packages; do print "step=install $r"; (cd $parent/$r && bun install --silent && bun link >/dev/null); done
  print "step=install ozo"
  cd $target && bun install --silent
  # the station's state (streams, radio, chat salt) stays where it is: the new checkout shares the old one's data/
  if [[ ! -e data ]]; then local old=$(running); [[ -n $old && -d $old/data ]] && ln -s $old/data data; fi
  print "step=build station"
  bun run build:station >$logs/source-build.log 2>&1 || fail "dist/station did not build (see $logs/source-build.log)"
  print -r -- "$target $(hash $target)" > $ready
  print -r -- "prepared=$(hash $target)"
}

# reinstall the login item from DIR's own standby script (its plist names DIR as the working directory)
move() {
  local dir=$1 project=$2 run=$(running)
  [[ -x $dir/tools/station-standby.sh ]] || fail "$dir has no tools/station-standby.sh"
  [[ -n $run && $run != $dir ]] && print -r -- $run > $previous
  launchctl bootout gui/$(id -u)/$label 2>/dev/null || true
  OZO_PROJECT=$project $dir/tools/station-standby.sh install >/dev/null
  print -r -- "switched=$dir"
}

switch() {
  local target=$(expand $1) project=""
  [[ -n $2 ]] && project=$(expand $2)
  [[ "$(cat $ready 2>/dev/null)" == "$target $(own $target)" ]] || fail "prepare $target first (or again: it changed since)"
  [[ -z $project || -f $project/Staging/stage.py ]] || fail "$project is not a music project (no Staging/stage.py)"
  move $target "$project"
}

back() {
  local dir=$(cat $previous 2>/dev/null || true)
  [[ -n $dir && -d $dir ]] || fail "no earlier checkout recorded"
  # the earlier checkout knows its own project (a copy inside a project's Tools/ finds it by itself)
  move $dir ""
}

restart() {
  launchctl print gui/$(id -u)/$label >/dev/null 2>&1 || fail "the standby login item is not loaded"
  launchctl kickstart -k gui/$(id -u)/$label
  print "restarted=1"
}

case $1 in
  status) status ${2:-~/ozo} ;;
  prepare) prepare $2 $3 ;;
  switch) switch $2 $3 ;;
  back) back ;;
  restart) restart ;;
  *) print "usage: station-source.sh status|prepare|switch|back|restart"; exit 2 ;;
esac
