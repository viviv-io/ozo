#!/bin/zsh
# Tests the browser's plain logic (CommandStation/BrowserLogic.swift), the title-bar setting (ChromeLogic.swift) , the floating browser's rail (RailLogic.swift) and the relaunch state (LaunchLogic.swift) without building the app.
set -e
cd "${0:A:h}/.."
dir=$(mktemp -d "${TMPDIR:-/tmp}/starfield-logic.XXXXXX")
cp tools/test-logic.swift $dir/main.swift
swiftc -o $dir/test CommandStation/BrowserLogic.swift CommandStation/ChromeLogic.swift CommandStation/RailLogic.swift CommandStation/LaunchLogic.swift CommandStation/FocusLogic.swift CommandStation/SplashLogic.swift $dir/main.swift 2>&1 | grep -E "error" || true
$dir/test; rc=$?
rm -rf $dir
exit $rc
