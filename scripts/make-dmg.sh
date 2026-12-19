#!/bin/sh
# Builds the release app and a plain drag-to-Applications DMG (no Finder AppleScript, so it works headless
# and doesn't hit Tauri's Finder timeout). With --install, also copies the app into /Applications.
#   npm run dmg            build + DMG
#   npm run install-app    build + DMG + install
set -e
cd "$(dirname "$0")/.."

# cargo comes from rustup, which is often not on PATH (Homebrew's rustup, or a toolchain-only install).
if ! command -v cargo >/dev/null 2>&1; then
  for d in "$HOME/.cargo/bin" "$(brew --prefix rustup 2>/dev/null)/bin" "$HOME"/.rustup/toolchains/stable-*/bin; do
    if [ -x "$d/cargo" ]; then PATH="$d:$PATH"; break; fi
  done
  command -v cargo >/dev/null 2>&1 || { echo "cargo not found: install Rust with rustup first" >&2; exit 1; }
  export PATH
fi

npx tauri build --bundles app

VERSION=$(node -p "require('./package.json').version")
APP="src-tauri/target/release/bundle/macos/PhotoMark.app"
OUT="src-tauri/target/release/bundle/dmg/PhotoMark_${VERSION}_$(uname -m).dmg"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
codesign --verify --deep --strict "$APP" # a half-signed app is refused as "damaged" once downloaded
ditto "$APP" "$STAGE/PhotoMark.app"
ln -s /Applications "$STAGE/Applications"
mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
hdiutil create -volname PhotoMark -srcfolder "$STAGE" -ov -format UDZO "$OUT" >/dev/null 2>&1
hdiutil verify "$OUT" >/dev/null 2>&1
echo "DMG: $OUT"

if [ "$1" = "--install" ]; then
  if pgrep -f "/Applications/PhotoMark.app/Contents/MacOS/" >/dev/null; then
    echo "PhotoMark is running: quit it first, then run this again." >&2
    exit 1
  fi
  rm -rf /Applications/PhotoMark.app
  ditto "$APP" /Applications/PhotoMark.app
  xattr -dr com.apple.quarantine /Applications/PhotoMark.app 2>/dev/null || true
  echo "Installed: /Applications/PhotoMark.app"
fi
