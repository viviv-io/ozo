#!/bin/zsh
# Compiles the app's pure logic with its tests and runs them (no Xcode project, no app launch).
set -e
cd "${0:A:h}/.."
out=${TMPDIR:-/tmp}/ozo-test-logic
swiftc -O Ozo/MIDIParse.swift Ozo/Origin.swift tools/main.swift -o $out -framework AppKit -framework WebKit
$out
