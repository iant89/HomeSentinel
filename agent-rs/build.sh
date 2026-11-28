#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROFILE="${1:-release}"
TARGET="${2:-x86_64-pc-windows-gnu}"

cd "$SCRIPT_DIR"

echo "Building HomeSentinel Rust Agent ($PROFILE, $TARGET)..."

CARGO_ARGS=(build --workspace --target "$TARGET")
if [[ "$PROFILE" == "release" ]]; then
  CARGO_ARGS+=(--release)
fi

cargo "${CARGO_ARGS[@]}"

echo "Build succeeded. Binaries available in: $SCRIPT_DIR/target/$TARGET/$PROFILE"
