#!/bin/bash
set -euo pipefail
SRC="$(cd "$(dirname "$0")/../Resources/client" && pwd)"
APP="$HOME/Library/Application Support/FloBamaOccupancy"
LABEL="com.flobama.occupancy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$APP/logs"
chmod 700 "$APP"
LOG="$APP/logs/setup.log"
export PATH="$APP/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
alert(){
  /usr/bin/osascript - "$1" <<'AS' >/dev/null
on run argv
  display dialog (item 1 of argv) with title "FloBama Occupancy" buttons {"OK"} default button "OK"
end run
AS
}
confirm(){
  /usr/bin/osascript - "$1" <<'AS' >/dev/null
on run argv
  display dialog (item 1 of argv) with title "FloBama Occupancy" buttons {"Cancel", "Continue"} default button "Continue"
end run
AS
}
ask(){
  /usr/bin/osascript - "$1" "$2" "$3" <<'AS'
on run argv
 if (item 3 of argv) is "hidden" then
   set result to display dialog (item 1 of argv) default answer (item 2 of argv) with title "FloBama Occupancy" with hidden answer buttons {"Cancel", "Continue"} default button "Continue"
 else
   set result to display dialog (item 1 of argv) default answer (item 2 of argv) with title "FloBama Occupancy" buttons {"Cancel", "Continue"} default button "Continue"
 end if
 return text returned of result
end run
AS
}
notify(){
  /usr/bin/osascript - "$1" <<'AS' >/dev/null 2>&1 || true
on run argv
  display notification (item 1 of argv) with title "FloBama Occupancy"
end run
AS
}
fail(){
  rm -f "$APP/armed.json"
  alert "$1

Setup details: $LOG" || true
  exit 1
}
# Prevent two launchers from installing at once. A stale lock is safe to clear after checking its PID.
LOCK="$APP/launcher.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  old="$(cat "$LOCK/pid" 2>/dev/null || true)"
  if [[ "$old" =~ ^[0-9]+$ ]] && kill -0 "$old" 2>/dev/null; then
    alert "FloBama Occupancy is already open. Use its existing window." || true
    exit 0
  fi
  rm -f "$LOCK/pid"; rmdir "$LOCK" 2>/dev/null || true
  mkdir "$LOCK" || exit 1
fi
echo $$ > "$LOCK/pid"
cleanup(){ rm -f "$APP/armed.json" "$LOCK/pid"; rmdir "$LOCK" 2>/dev/null || true; }
trap cleanup EXIT
trap 'exit 130' INT TERM
# A fresh open never automatically arms scans.
rm -f "$APP/armed.json"

ensure_node(){
  NODE="$(command -v node || true)"
  if [[ -x "$NODE" ]] && "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)' >/dev/null 2>&1; then return; fi
  local version=v22.24.0 arch hash tmp file
  case "$(uname -m)" in
    arm64) arch=darwin-arm64;hash=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
    x86_64) arch=darwin-x64;hash=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
    *) fail "Unsupported Mac processor." ;;
  esac
  confirm "FloBama Occupancy needs Node.js. Download the verified Node.js runtime now?" || exit 0
  notify "Downloading Node.js…"
  tmp="$(mktemp -d "$APP/node-download.XXXXXX")"
  file="node-$version-$arch.tar.gz"
  if ! curl -fLS --retry 2 --proto '=https' "https://nodejs.org/dist/$version/$file" -o "$tmp/$file" >>"$LOG" 2>&1 ||
     ! (cd "$tmp"; printf '%s  %s\n' "$hash" "$file" | shasum -a 256 -c -) >>"$LOG" 2>&1 ||
     ! tar -xzf "$tmp/$file" -C "$tmp" >>"$LOG" 2>&1; then
    rm -rf "$tmp"; fail "Node.js download or verification failed. Check internet access and reopen the app."
  fi
  rm -rf "$APP/node"
  mv "$tmp/node-$version-$arch" "$APP/node"
  rm -rf "$tmp"
  NODE="$APP/node/bin/node"
}

version="$(cat "$SRC/VERSION")"
installed="$(cat "$APP/VERSION" 2>/dev/null || true)"
WINDOW="$APP/FloBama Occupancy Window.app/Contents/MacOS/desktop-ui"
if [[ "$version" != "$installed" || ! -x "$WINDOW" || ! -f "$PLIST" || ! -f "$APP/config.json" ]]; then
  confirm "Install or update FloBama Occupancy $version? The client will start disarmed. No camera will move during installation." || exit 0
  if ! xcode-select -p >/dev/null 2>&1 || ! xcrun --find clang++ >/dev/null 2>&1 || ! xcrun --find swiftc >/dev/null 2>&1; then
    alert "Apple Command Line Tools are required for this first-time setup. Click OK to launch Apple's installer, then reopen FloBama Occupancy once installation has finished." || exit 0
    xcode-select --install >>"$LOG" 2>&1 || true
    exit 0
  fi
  if [[ -f "$APP/ndi-sdk-dir" ]]; then export NDI_SDK_DIR="$(cat "$APP/ndi-sdk-dir")"; fi
  if ! bash "$SRC/native/build.sh" --check >>"$LOG" 2>&1; then
    choice="$(/usr/bin/osascript <<'AS'
button returned of (display dialog "The NDI SDK for Apple is required. Download it from NDI, or choose its folder if it is already installed in a custom location." with title "FloBama Occupancy" buttons {"Cancel", "Locate SDK", "Download SDK"} default button "Download SDK")
AS
)" || exit 0
    if [[ "$choice" == "Download SDK" ]]; then open "https://ndi.video/for-developers/ndi-sdk/"; exit 0; fi
    if [[ "$choice" == "Locate SDK" ]]; then
      NDI_SDK_DIR="$(/usr/bin/osascript -e 'POSIX path of (choose folder with prompt "Locate the NDI SDK for Apple folder containing include and lib")')" || exit 0
      export NDI_SDK_DIR
      bash "$SRC/native/build.sh" --check >>"$LOG" 2>&1 || fail "The selected directory does not contain the required NDI headers and library."
      printf '%s
' "$NDI_SDK_DIR" > "$APP/ndi-sdk-dir"
    else exit 0; fi
  fi
  ensure_node
  notify "Building the local camera helper and desktop window…"
  if [[ ! -f "$APP/config.json" ]]; then
    BASE="$(ask "FloBama OS address" "https://flobama-os.vercel.app" normal)" || exit 0
    TOKEN="$(ask "Paste the client token from FloBama OS → Cameras → Live Occupancy → Generate / rotate client token." "" hidden)" || exit 0
    printf '%s\n%s\n' "$BASE" "$TOKEN" | OCCUPANCY_NODE_BIN="$NODE" bash "$SRC/macos/install.sh" >>"$LOG" 2>&1 || fail "Setup failed. Open the setup log for the exact error."
    unset TOKEN
  else
    OCCUPANCY_NODE_BIN="$NODE" bash "$SRC/macos/install.sh" >>"$LOG" 2>&1 || fail "Upgrade failed. Open the setup log for the exact error."
  fi
fi
NODE="$(cat "$APP/node-path" 2>/dev/null || true)"
[[ -x "$NODE" ]] || fail "The installed Node runtime is missing. Remove the installed VERSION file and reopen the app."
if ! launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  rm -f "$APP/ui.json"
  launchctl bootstrap "gui/$(id -u)" "$PLIST" >>"$LOG" 2>&1 || fail "Could not start the occupancy background client."
fi
url=""
for _ in $(seq 1 30); do
  if [[ -f "$APP/ui.json" ]]; then
    url="$("$NODE" -e 'try{const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.kill(s.pid,0);const u=new URL(s.url);if(u.protocol==="http:"&&u.hostname==="127.0.0.1"&&/^\/[a-f0-9]{64}\/$/.test(u.pathname))process.stdout.write(s.url)}catch{}' "$APP/ui.json")"
    [[ -z "$url" ]] || break
  fi
  sleep 0.5
done
[[ -n "$url" ]] || fail "The local desktop server did not start. Check $APP/logs/error.log."
"$WINDOW" "$url" || fail "The desktop window could not open."
