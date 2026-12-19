#!/bin/bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo "Room View setup runs on macOS."; exit 1; }
APP="$HOME/Library/Application Support/FloBamaOccupancy"
SUPPORT="$HOME/Library/Application Support/FloBama Mac Camera"
CONFIG="$SUPPORT/room-view-test.config.json"
# An explicitly opened staged worker must run its own version, not the
# version of the desktop shell. The standalone launcher still uses the
# installed version when it has no colocated application-support bundle.
SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_BUNDLE="$(dirname "$SCRIPT_DIR")"
BUNDLE_ROOT="$(cd -P "$APP/room-worker-bundles" 2>/dev/null && pwd || true)"
VERSION="$(cat "$APP/VERSION" 2>/dev/null || true)"
if [[ -n "$BUNDLE_ROOT" && "$SCRIPT_DIR" == "$SCRIPT_BUNDLE/room-setup" &&
      "$(dirname "$SCRIPT_BUNDLE")" == "$BUNDLE_ROOT" ]]; then
  VERSION="$(basename "$SCRIPT_BUNDLE")"
fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Open FloBama OS once to install its local files."; exit 1; }
BUNDLE="$APP/room-worker-bundles/$VERSION"
[[ -s "$BUNDLE/package-lock.json" && -s "$BUNDLE/native/build.sh" && -s "$BUNDLE/index.mjs" ]] ||
  { echo "Update FloBama OS to a package with the Room View worker first."; exit 1; }
NODE="$(cat "$APP/node-path" 2>/dev/null || true)"
[[ "$NODE" == /* && -x "$NODE" ]] || { echo "Open the FloBama OS launcher to set up Node."; exit 1; }
export PATH="$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin"
command -v npm >/dev/null || { echo "The Node installation needs npm for the pinned Room View dependencies."; exit 1; }
SDK="${NDI_SDK_DIR:-/Library/NDI SDK for Apple}"
[[ -f "$SDK/include/Processing.NDI.Lib.h" ]] || { echo "Install the official NDI SDK for Apple before starting Room View."; exit 1; }
xcode-select -p >/dev/null 2>&1 || { echo "Install Apple Command Line Tools before compiling the NDI helper."; exit 1; }


# Never replace a running standalone camera connector or reuse its token concurrently.
if [[ -r "$SUPPORT/connector.pid" ]]; then
  prior="$(tr -d '[:space:]' < "$SUPPORT/connector.pid")"
  if [[ "$prior" =~ ^[1-9][0-9]*$ ]] && kill -0 "$prior" 2>/dev/null; then
    echo "Quit the existing FloBama Mac Camera connector yourself before starting Room View."
    exit 1
  fi
fi

# Settings explicitly selects an existing paired production worker. Never ask
# for a pairing code, look at other environments, or change the local PTZ block.
settings=0
case "${1:-}" in
  --prepare-settings|--start-settings)
    [[ "$SCRIPT_BUNDLE" == "$BUNDLE" ]] || { echo "Use the staged worker bundle."; exit 1; }
    settings=1; CONFIG="$SUPPORT/room-view-pilot.config.json"
    "$NODE" --input-type=module -e '
      import {readFileSync} from "node:fs";
      try {
        const c=JSON.parse(readFileSync(process.argv[1],"utf8"));
        if(c.apiBase!=="https://admin.flobamadowntown.com"||typeof c.token!=="string"||!c.token)process.exit(1);
      } catch { process.exit(1); }' "$CONFIG" || { echo "The existing booth pairing could not be verified."; exit 1; }
    if [[ "$1" == --prepare-settings ]]; then
      umask 077
      (cd "$BUNDLE" && npm ci --omit=dev --ignore-scripts --no-bin-links --no-fund --no-audit)
      tmp="$(mktemp "$BUNDLE/room-native.XXXXXX")"
      trap 'rm -f "$tmp"' EXIT
      NDI_SDK_DIR="$SDK" ROOM_NATIVE_OUTPUT="$tmp" bash "$BUNDLE/native/build.sh"
      mv "$tmp" "$BUNDLE/room-native-settings"
      exit 0
    fi
    [[ -x "$BUNDLE/room-native-settings" && -d "$BUNDLE/node_modules" ]] ||
      { echo "Prepare the worker before starting it."; exit 1; }
    ;;
esac

if [[ "$settings" == 1 ]]; then
  pilot=1
  second=""
  IFS= read -r first
else
printf 'FloBama Room View worker %s\n' "$VERSION"
printf '%s\n' 'Room View is a single-view LAN pilot. Set it up on an idle booth or test Mac.' 'This does not change the LED wall, OBS, or Ecamm. External movement starts blocked.'
printf 'Type TEST ROOM VIEW for the bench, or PILOT ROOM VIEW for the FloBama booth: '
IFS= read -r accepted
case "$accepted" in
  "TEST ROOM VIEW") pilot=0 ;;
  "PILOT ROOM VIEW") pilot=1; CONFIG="$SUPPORT/room-view-pilot.config.json" ;;
  *) exit 0 ;;
esac
printf 'Exact NDI name for camera 1: '
IFS= read -r first
second=""
if [[ "$pilot" == 0 ]]; then
  printf 'Exact NDI name for camera 2 (optional): '
  IFS= read -r second
fi
fi
export FLOBAMA_ROOM_VIEW_NDI_SOURCES
FLOBAMA_ROOM_VIEW_NDI_SOURCES="$("$NODE" --input-type=module -e '
  const names=process.argv.slice(1).map(s=>s.trim()).filter(Boolean);
  if (names.length<1 || names.length>2 || new Set(names).size!==names.length ||
      names.some(s=>s.length>200||/[\x00-\x1f\x7f]/.test(s))) process.exit(2);
  process.stdout.write(JSON.stringify(names));' "$first" "$second")"

umask 077
mkdir -p "$SUPPORT"
lock="$SUPPORT/room-view-running"
mkdir "$lock" 2>/dev/null || { echo "A Room View session may already be running. Close that session first."; exit 1; }
worker=""
clean() {
  if [[ -n "$worker" ]] && kill -0 "$worker" 2>/dev/null; then kill "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true; fi
  rm -f "$lock/room-native"
  rmdir "$lock" 2>/dev/null || true
}
trap clean EXIT
trap 'exit 130' INT TERM
[[ "$settings" == 1 ]] || touch "$SUPPORT/external-control-disabled"
if [[ ! -f "$CONFIG" ]]; then
  if [[ "$pilot" == 1 ]]; then
    origin="https://admin.flobamadowntown.com"
  else
    printf 'Test FloBama dashboard origin (not the live site): '
    IFS= read -r origin
  fi
  "$NODE" --input-type=module -e '
    import {writeFileSync} from "node:fs";
    const [file,address,pilot]=process.argv.slice(1);
    try {
      const url=new URL(address);
      const blocked=["admin.flobamadowntown.com","flobama-os.vercel.app","flobamadowntown.com"];
      const isLoopback=["localhost","127.0.0.1"].includes(url.hostname);
      if ((pilot==="1" ? url.origin!=="https://admin.flobamadowntown.com" : blocked.includes(url.hostname)) || url.username || url.password || url.pathname!=="/" ||
          url.search || url.hash || !(url.protocol==="https:" || (isLoopback && url.protocol==="http:"))) throw Error();
      writeFileSync(file,JSON.stringify({apiBase:url.origin,label:pilot==="1"?"FloBama Room View Booth":"Room View Test Mac",remoteControlEnabled:true,useSimulatedCameras:false,menubarEnabled:false},null,2)+"\n",{mode:0o600,flag:"wx"});
    } catch { console.error("Enter a separate test origin, not a production hostname.");process.exit(1); }' "$CONFIG" "$origin" "$pilot"
  printf 'Private one-time camera pairing code from that dashboard: '
  IFS= read -rs pairing
  printf '\n'
  if ! printf '%s\n' "$pairing" | "$NODE" "$BUNDLE/index.mjs" --pair --pair-code-stdin "$CONFIG"; then
    unset pairing
    rm -f "$CONFIG"
    exit 1
  fi
  unset pairing
else
  "$NODE" --input-type=module -e '
    import {readFileSync} from "node:fs";
    const c=JSON.parse(readFileSync(process.argv[1],"utf8")),u=new URL(c.apiBase),pilot=process.argv[2];
    const production=["admin.flobamadowntown.com","flobama-os.vercel.app","flobamadowntown.com"];
    if (!c.token || (pilot==="1" ? u.origin!=="https://admin.flobamadowntown.com" : production.includes(u.hostname))) {
      console.error("This saved pairing does not match the selected Room View mode.");process.exit(1);
    }' "$CONFIG" "$pilot"
fi
built="$lock/room-native"
if [[ "$settings" == 1 ]]; then
  cp "$BUNDLE/room-native-settings" "$built"
else
printf '%s\n' 'Installing the pinned connector dependencies in the versioned FloBama worker folder…'
(cd "$BUNDLE" && npm ci --omit=dev --ignore-scripts --no-bin-links --no-fund --no-audit)
NDI_SDK_DIR="$SDK" ROOM_NATIVE_OUTPUT="$built" bash "$BUNDLE/native/build.sh"

fi
mv "$built" "$SUPPORT/room-native"
FLOBAMA_LAN_ROOM_VIEW=1 "$NODE" "$BUNDLE/index.mjs" "$CONFIG" &
worker=$!
wait "$worker"
