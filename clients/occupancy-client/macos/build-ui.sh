#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?Desktop UI output path required}"
staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-12.0}"
xcrun clang -fobjc-arc -fblocks -Wall -Wextra -c "$here/SyphonPreview.m" -o "$staging/syphon-preview.o"
xcrun swiftc -framework AppKit -framework WebKit -framework Security -framework Metal -framework CoreImage -framework ImageIO \
  -import-objc-header "$here/SyphonPreview.h" "$here/ui.swift" "$staging/syphon-preview.o" -o "$out"
