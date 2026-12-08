#!/bin/zsh
# Tests the widgets' plain logic (StarfieldWidgets/WidgetLogic.swift) without building the app.
set -e
cd "${0:A:h}/.."
dir=$(mktemp -d "${TMPDIR:-/tmp}/starfield-widgets.XXXXXX")
cp tools/test-widgets.swift $dir/main.swift
swiftc -o $dir/test StarfieldWidgets/WidgetLogic.swift $dir/main.swift 2>&1 | grep -E "error" || true
$dir/test; rc=$?
rm -rf $dir
exit $rc
