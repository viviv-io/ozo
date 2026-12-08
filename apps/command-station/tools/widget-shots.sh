#!/bin/zsh
# Draws the widgets' faces into PNGs (tools/widget-shots.swift): every size, both pools, the three states.
# Usage: tools/widget-shots.sh [out-dir]   (default: a temp folder, printed at the end)
set -e
cd "${0:A:h}/.."
dir=$(mktemp -d "${TMPDIR:-/tmp}/starfield-shots.XXXXXX")
out=${1:-$dir/out}
cp tools/widget-shots.swift $dir/main.swift
swiftc -o $dir/shots StarfieldWidgets/WidgetLogic.swift StarfieldWidgets/Glyphs.swift StarfieldWidgets/Faces.swift StarfieldWidgets/WidgetIntents.swift StarfieldWidgets/Feed.swift $dir/main.swift 2>&1 | grep -E "error" || true
$dir/shots "$out"
echo "shots in $out"
