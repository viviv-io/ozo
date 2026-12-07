#!/bin/zsh
# Renders the ozo island app icon (Ozo/Assets.xcassets/AppIconIsland.appiconset) from one of the island marks.
#   tools/island/icons.sh [a|b|c]     default a, the placeholder until the logo pick (design pass ozo-island-mark)
# The Mac icons keep the rounded ground; the iOS icon is full bleed (iOS rounds it). WebKit (qlmanage) draws the SVG.
set -eu
cd "${0:A:h}"
v=${1:-a}; src=icon-$v.svg
[[ -f $src ]] || { print "✗ no $src"; exit 1; }
tmp=$(mktemp -d); out=../../Ozo/Assets.xcassets/AppIconIsland.appiconset
mkdir -p $out
# Full bleed for iOS: the ground's square only, corners square, no rim.
sed -e 's/viewBox="0 0 1024 1024"/viewBox="100 100 824 824"/' -e 's/rx="185"/rx="0"/g' -e 's/<rect x="101.5"[^>]*\/>//' $src > $tmp/ios.svg
cp $src $tmp/mac.svg
qlmanage -t -s 1024 -o $tmp $tmp/mac.svg $tmp/ios.svg >/dev/null 2>&1
magick $tmp/ios.svg.png -resize 1024x1024! -background '#05050a' -alpha remove -alpha off $out/ios-1024.png
for s in 16 32 64 128 256 512 1024; do magick $tmp/mac.svg.png -resize ${s}x${s} $out/mac-$s.png; done
cp ../../Ozo/Assets.xcassets/AppIcon.appiconset/Contents.json $out/Contents.json   # the same sizes as ozo's own icon
cp $src ../../../../modules/ozo-studio/public-island/favicon.svg                      # the island web build's favicon
rm -rf $tmp
print "✓ AppIconIsland from icon-$v.svg"
