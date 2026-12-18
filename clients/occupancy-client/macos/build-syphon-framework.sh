#!/bin/bash
# Run on a build Mac with full Xcode. Builds, but never installs, the optional SDK.
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo "A Mac with full Xcode is required." >&2; exit 1; }
dest="$(cd "${1:?Pass an existing output directory}" && pwd)"
[[ ! -e "$dest/Syphon.framework" ]] || { echo "Use an empty output path." >&2; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
readonly revision=f4761677a45b8034a3c2069ec0f3d2553da81fba
git -C "$tmp" init -q
git -C "$tmp" fetch --depth 1 https://github.com/Syphon/Syphon-Framework.git "$revision"
git -C "$tmp" checkout -q --detach FETCH_HEAD
[[ "$(git -C "$tmp" rev-parse HEAD)" == "$revision" ]]
xcodebuild -project "$tmp/Syphon.xcodeproj" -target Syphon -configuration Release \
  "CONFIGURATION_BUILD_DIR=$tmp/products" CODE_SIGNING_ALLOWED=NO MACOSX_DEPLOYMENT_TARGET=12.0 \
  'ARCHS=arm64 x86_64' ONLY_ACTIVE_ARCH=NO build
/usr/bin/ditto "$tmp/products/Syphon.framework" "$dest/Syphon.framework"
/bin/cp "$tmp/License.txt" "$dest/Syphon-LICENSE.txt"
echo "Built the optional Syphon framework at $dest/Syphon.framework. Nothing was installed."
