#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?Desktop UI output path required}"
staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-12.0}"
xcrun clang -fobjc-arc -fblocks -Wall -Wextra -c "$here/SyphonPreview.m" -o "$staging/syphon-preview.o"
cp "$here/ui.swift" "$staging/main.swift"
xcrun swiftc -framework AppKit -framework AVFoundation -framework CoreMedia -framework Network -framework ColorSync -framework WebKit -framework Security -framework Metal -framework CoreImage -framework ImageIO \
  -import-objc-header "$here/SyphonPreview.h" "$staging/main.swift" "$here/DirectWallPlayer.swift" "$here/RoomAudio.swift" "$staging/syphon-preview.o" -o "$out"
