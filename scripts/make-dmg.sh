#!/bin/sh
# Builds a plain drag-to-Applications DMG from the bundled .app (no Finder AppleScript, works headless).
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
APP="src-tauri/target/release/bundle/macos/PhotoMark.app"
OUT="src-tauri/target/release/bundle/dmg/PhotoMark_${VERSION}_$(uname -m).dmg"
STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
hdiutil create -volname PhotoMark -srcfolder "$STAGE" -ov -format UDZO "$OUT" >/dev/null
rm -rf "$STAGE"
echo "$OUT"
