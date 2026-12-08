#!/usr/bin/env bash
# Builds the StageBoard desktop app (#780) from this checkout and puts it where the Host serves its updates (/app/desktop): the Linux
# AppImage and .deb (the .deb also for a Headless Host, #1084), the Windows installer and electron-builder's update feeds (latest-linux.yml, latest.yml) in $STAGEBOARD_APP_DIR/desktop
# (default ~/stageboard-data/app/desktop). Run it on every redeploy that changes stage-pwa or the desktop app, after
# scripts/build-android-app.sh (which builds stage-pwa), so players update to the same commit the host runs.
#
# Built on the dev VM, which has Wine (the host needs none): pass the host's folder as the target and the packages are copied there
# over ssh, e.g.  scripts/build-desktop-app.sh marco-linux@192.168.178.158:stageboard-data/app/desktop
# Check out the commit the host runs first.
#
# The version is 1.<commit count>.0 - the Android app's code as a version the updater compares. The Windows installer needs Wine on Linux
# (electron-builder runs NSIS' parts through it); without Wine only the Linux AppImage is built and Windows players are not offered updates.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TARGET=${1:-}
OUT=${STAGEBOARD_APP_DIR:-$HOME/stageboard-data/app}/desktop
CODE=${STAGEBOARD_VERSION_CODE:-$(git -C "$ROOT" rev-list --count HEAD)}
export STAGEBOARD_DESKTOP_VERSION="1.$CODE.0"

cd "$ROOT"
# On the host the Android script has just built stage-pwa; anywhere else it may be from another commit.
if [[ "$TARGET" == *:* || ! -d packages/stage-pwa/dist ]]; then npm run build -w stage-pwa; fi
npm run build -w desktop
DIST=packages/desktop/build/dist
rm -rf "$DIST"
npm run package:linux -w desktop
if command -v wine >/dev/null; then
  npm run package:win -w desktop
else
  echo "No Wine on this machine - no Windows installer (Windows players get no updates from this host)" >&2
fi

if [[ "$TARGET" == *:* ]]; then
  # Another machine: packages first, the feeds last (an updater reading a feed finds the package it names), then old versions go.
  REMOTE=${TARGET%%:*}
  DIR=${TARGET#*:}
  ssh "$REMOTE" mkdir -p "$DIR"
  shopt -s nullglob
  rsync -t "$DIST"/*.AppImage "$DIST"/*.deb "$DIST"/*.exe "$DIST"/*.blockmap "$TARGET/"
  for f in "$DIST"/latest-linux.yml "$DIST"/latest.yml; do
    [ -f "$f" ] && rsync -t "$f" "$TARGET/"
  done
  ssh "$REMOTE" "find '$DIR' -maxdepth 1 -type f -name 'StageBoard-*' ! -name '*$STAGEBOARD_DESKTOP_VERSION*' -delete; ls -la '$DIR'"
  echo "StageBoard desktop $STAGEBOARD_DESKTOP_VERSION -> $TARGET"
  exit 0
fi

# Packages first, the feeds last: an updater reading a feed finds the package it names.
mkdir -p "$OUT"
for f in "$DIST"/*.AppImage "$DIST"/*.deb "$DIST"/*.exe "$DIST"/*.blockmap; do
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
