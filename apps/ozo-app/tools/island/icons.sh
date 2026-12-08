#!/bin/zsh
# Renders ozo island's app icons from the island marks (design pass ozo-island-mark; picked 7 Dec 2026: B Horizon
# as the default, A Palm badge as a choice).
#   tools/island/icons.sh [default] [choice]     default b, choice a
# Writes, in Ozo/Assets.xcassets:
#   AppIconIsland.appiconset       the default icon (Mac sizes with the rounded ground, iOS full bleed)
#   AppIconIslandPalm.appiconset   the choice as an iOS alternate icon (Island.xcconfig lists it)
#   IslandIconPalm.imageset        the choice for the Mac, which sets it as the Dock icon at launch
# and the island web build's favicon (the default). WebKit (qlmanage) draws the SVGs.
set -eu
cd "${0:A:h}"
def=${1:-b}; alt=${2:-a}
for v in $def $alt; do [[ -f icon-$v.svg ]] || { print "✗ no icon-$v.svg"; exit 1; }; done
tmp=$(mktemp -d); cat=../../Ozo/Assets.xcassets

# draw <letter> <name>: <name>-mac.png (rounded ground) and <name>-ios.png (full bleed: the square only, no rim)
draw() {
  sed -e 's/viewBox="0 0 1024 1024"/viewBox="100 100 824 824"/' -e 's/rx="185"/rx="0"/g' -e 's/<rect x="101.5"[^>]*\/>//' icon-$1.svg > $tmp/$2-ios.svg
  cp icon-$1.svg $tmp/$2-mac.svg
  qlmanage -t -s 1024 -o $tmp $tmp/$2-mac.svg $tmp/$2-ios.svg >/dev/null 2>&1
  magick $tmp/$2-ios.svg.png -resize 1024x1024! -background '#05050a' -alpha remove -alpha off $tmp/$2-ios.png
  mv $tmp/$2-mac.svg.png $tmp/$2-mac.png
}
draw $def main; draw $alt alt

out=$cat/AppIconIsland.appiconset; mkdir -p $out
cp $tmp/main-ios.png $out/ios-1024.png
for s in 16 32 64 128 256 512 1024; do magick $tmp/main-mac.png -resize ${s}x${s} $out/mac-$s.png; done
cp $cat/AppIcon.appiconset/Contents.json $out/Contents.json   # the same sizes as ozo's own icon

out=$cat/AppIconIslandPalm.appiconset; mkdir -p $out
cp $tmp/alt-ios.png $out/ios-1024.png
cat > $out/Contents.json <<'JSON'
{
  "images" : [
    { "filename" : "ios-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" }
  ],
  "info" : { "author" : "xcode", "version" : 1 }
}
JSON

out=$cat/IslandIconPalm.imageset; mkdir -p $out
magick $tmp/alt-mac.png -resize 512x512 $out/mac-512.png
cat > $out/Contents.json <<'JSON'
{
  "images" : [
    { "filename" : "mac-512.png", "idiom" : "mac", "scale" : "1x" }
  ],
  "info" : { "author" : "xcode", "version" : 1 }
}
JSON

cp icon-$def.svg ../../../../modules/ozo-studio/public-island/favicon.svg
rm -rf $tmp
print "✓ ozo island icons: default icon-$def.svg, choice icon-$alt.svg"
