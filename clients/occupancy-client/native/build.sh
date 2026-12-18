#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${NDI_SDK_DIR:=/Library/NDI SDK for Apple}"
INC="$NDI_SDK_DIR/include"
LIB="$NDI_SDK_DIR/lib/macOS"
if [[ ! -f "$LIB/libndi.dylib" && -d "$NDI_SDK_DIR/lib" ]]; then
  found="$(find "$NDI_SDK_DIR/lib" -name libndi.dylib -type f -print -quit)"
  [[ -z "$found" ]] || LIB="$(dirname "$found")"
fi
if [[ ! -f "$INC/Processing.NDI.Lib.h" || ! -f "$LIB/libndi.dylib" ]]; then
  printf '%s\n' "Install the official NDI SDK for Apple, then set NDI_SDK_DIR to its root (include/ and lib/macOS/)." >&2
  exit 1
fi
if [[ "${1:-}" == --check ]]; then exit 0; fi
OUT="${OCCUPANCY_NATIVE_OUTPUT:-$PWD/occupancy-native}"
xcrun clang++ -std=c++17 -fobjc-arc -O2 -mmacosx-version-min=12.0 \
  -I"$INC" -L"$LIB" -Wl,-rpath,"$LIB" -lndi \
  -framework Foundation -framework Vision -framework CoreVideo -framework CoreImage -framework ImageIO -framework CoreGraphics occupancy.mm -o "$OUT"
