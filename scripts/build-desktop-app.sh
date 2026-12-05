#!/usr/bin/env bash
# Builds the StageBoard desktop app (#780) from this checkout and puts it where the Host serves its updates (/app/desktop): the Linux
# AppImage, the Windows installer and electron-builder's update feeds (latest-linux.yml, latest.yml) in $STAGEBOARD_APP_DIR/desktop
# (default ~/stageboard-data/app/desktop). Run it on every redeploy that changes stage-pwa or the desktop app, after
# scripts/build-android-app.sh (which builds stage-pwa), so players update to the same commit the host runs.
#
# The version is 1.<commit count>.0 - the Android app's code as a version the updater compares. The Windows installer needs Wine on Linux
# (electron-builder runs NSIS' parts through it); without Wine only the Linux AppImage is built and Windows players are not offered updates.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${STAGEBOARD_APP_DIR:-$HOME/stageboard-data/app}/desktop
CODE=${STAGEBOARD_VERSION_CODE:-$(git -C "$ROOT" rev-list --count HEAD)}
export STAGEBOARD_DESKTOP_VERSION="1.$CODE.0"

cd "$ROOT"
[ -d packages/stage-pwa/dist ] || npm run build -w stage-pwa
npm run build -w desktop
DIST=packages/desktop/build/dist
rm -rf "$DIST"
npm run package:linux -w desktop
if command -v wine >/dev/null; then
  npm run package:win -w desktop
else
  echo "No Wine on this machine - no Windows installer (Windows players get no updates from this host)" >&2
fi

# Packages first, the feeds last: an updater reading a feed finds the package it names.
mkdir -p "$OUT"
for f in "$DIST"/*.AppImage "$DIST"/*.exe "$DIST"/*.blockmap; do
  [ -f "$f" ] && cp "$f" "$OUT/.$(basename "$f").tmp" && mv "$OUT/.$(basename "$f").tmp" "$OUT/$(basename "$f")"
done
for f in "$DIST"/latest-linux.yml "$DIST"/latest.yml; do
  [ -f "$f" ] || continue
  cp "$f" "$OUT/.$(basename "$f").tmp" && mv "$OUT/.$(basename "$f").tmp" "$OUT/$(basename "$f")"
done
# Only this version's packages stay.
find "$OUT" -maxdepth 1 -type f -name 'StageBoard-*' ! -name "*$STAGEBOARD_DESKTOP_VERSION*" -delete
echo "StageBoard desktop $STAGEBOARD_DESKTOP_VERSION -> $OUT"
ls -la "$OUT"
