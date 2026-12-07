#!/bin/zsh
# Debug builds: ask the running ozo app something without bringing it forward (see Ozo/DebugProbe.swift).
#   tools/probe.sh windows | 'eval:return location.href' | key:cmd+r
log=~/Library/Logs/ozo/probe.log
n=$(wc -l < $log 2>/dev/null || echo 0)
osascript -l JavaScript -e "ObjC.import('Foundation'); \$.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately('io.viviv.ozo.probe', $(printf '%s' "$1" | python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()))'), \$(), true)" >/dev/null
sleep ${2:-1}
tail -n +$((n+1)) $log 2>/dev/null
