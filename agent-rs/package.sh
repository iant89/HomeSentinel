#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-x86_64-pc-windows-gnu}"

cd "$SCRIPT_DIR"

"$SCRIPT_DIR/build.sh" release "$TARGET"

BIN_DIR="$SCRIPT_DIR/target/$TARGET/release"
DIST_DIR="$SCRIPT_DIR/dist"
STAGING_DIR="$DIST_DIR/staging"
ZIP_PATH="$DIST_DIR/HomeSentinel-Agent-Setup.zip"

rm -rf "$STAGING_DIR"
mkdir -p "$STAGING_DIR"

BINARIES=(
  "homesentinel-installer.exe"
  "homesentinel-service.exe"
  "homesentinel-session.exe"
  "homesentinel-lockscreen.exe"
  "homesentinel-screen.exe"
)

for bin in "${BINARIES[@]}"; do
  src="$BIN_DIR/$bin"
  if [[ ! -f "$src" ]]; then
    echo "Error: Missing compiled binary: $src" >&2
    exit 1
  fi
  cp "$src" "$STAGING_DIR/$bin"
done

rm -f "$ZIP_PATH"
if command -v zip >/dev/null 2>&1; then
  (cd "$STAGING_DIR" && zip -q "$ZIP_PATH" ./*)
elif command -v python3 >/dev/null 2>&1; then
  python3 -c "import shutil; shutil.make_archive('$DIST_DIR/HomeSentinel-Agent-Setup', 'zip', '$STAGING_DIR')"
else
  echo "Error: Neither 'zip' nor 'python3' is available to create $ZIP_PATH" >&2
  exit 1
fi

echo "Packaged installer bundle: $ZIP_PATH"
echo "Extract the zip on the target Windows PC and run homesentinel-installer.exe as Administrator."
