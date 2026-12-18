#!/bin/bash
set -euo pipefail
SRC="$(cd "$(dirname "$0")/../Resources/client" && pwd)"
APP="$HOME/Library/Application Support/FloBamaOccupancy"
LABEL="com.flobama.occupancy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$APP/logs"
chmod 700 "$APP"
LOG="$APP/logs/setup.log"
ERROR_LOG="$APP/logs/error.log"
CLIENT_LOG="$APP/logs/client.log"
# Finder hides ~/Library. Always create the actual log files before any setup
# step so the error dialog can open the folder even if installation never starts.
umask 077
touch "$LOG" "$ERROR_LOG" "$CLIENT_LOG"
chmod 600 "$LOG" "$ERROR_LOG" "$CLIENT_LOG"
printf '\n[%s] Occupancy launcher started\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" >>"$LOG"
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
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$1" >>"$LOG"
  choice="$(/usr/bin/osascript - "$1" <<'AS'
on run argv
  button returned of (display dialog (item 1 of argv) & return & return & "Choose Open Logs to reveal the actual diagnostics folder in Finder. Logs stay on this Mac." with title "FloBama Occupancy" buttons {"OK", "Open Logs"} default button "Open Logs")
end run
AS
)" || choice=OK
  if [[ "$choice" == "Open Logs" ]]; then
    /usr/bin/open "$APP/logs" || true
  fi
  exit 1
}
# Once a managed release has installed successfully, old copies of this
# launcher forward to it instead of silently downgrading the background service.
running_version="$(cat "$SRC/VERSION")"
managed_version="$(cat "$APP/active-release" 2>/dev/null || true)"
if [[ "$managed_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$managed_version" != "$running_version" ]]; then
  if [[ "$(printf '%s\n%s\n' "$running_version" "$managed_version" | /usr/bin/awk -F. '{printf "%06d%06d%06d\n",$1,$2,$3}' | /usr/bin/sort | /usr/bin/tail -1)" == "$(printf '%s\n' "$managed_version" | /usr/bin/awk -F. '{printf "%06d%06d%06d\n",$1,$2,$3}')" ]]; then
    managed_launcher="$APP/updates/$managed_version/FloBama Occupancy.app/Contents/MacOS/occupancy-launcher"
    if [[ -x "$managed_launcher" ]]; then exec "$managed_launcher"; fi
  fi
fi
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
  if [[ "${FLOBAMA_APPROVED_UPDATE:-}" != "$version" ]]; then
    confirm "Install or update FloBama Occupancy $version? The client will start disarmed. No camera will move during installation." || exit 0
  fi
  unset FLOBAMA_APPROVED_UPDATE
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
  if ! "$NODE" -e 'try{const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const u=new URL(c.apiBase);if(u.protocol!=="https:"||u.username||u.password||!(/^[A-Za-z0-9_-]{43}$/.test(c.token)))process.exit(1)}catch{process.exit(1)}' "$APP/config.json"; then
    BASE="$(ask "FloBama OS address" "https://flobama-os.vercel.app" normal)" || exit 0
    TOKEN="$(ask "Paste the client token from FloBama OS → Cameras → Live Occupancy → Generate / rotate client token." "" hidden)" || exit 0
    printf '%s\n%s\n' "$BASE" "$TOKEN" | OCCUPANCY_NODE_BIN="$NODE" bash "$SRC/macos/install.sh" --configure >>"$LOG" 2>&1 || fail "Installation failed. Open setup.log for the exact error."
    unset TOKEN
  else
    OCCUPANCY_NODE_BIN="$NODE" bash "$SRC/macos/install.sh" >>"$LOG" 2>&1 || fail "Upgrade failed. Open the setup log for the exact error."
  fi
fi
NODE="$(cat "$APP/node-path" 2>/dev/null || true)"
if [[ ! -x "$NODE" ]] || ! "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)' >/dev/null 2>&1; then
  # Force the next launch to reinstall using the detected/verified runtime.
  rm -f "$APP/VERSION"
  fail "The installed Node runtime is missing or incompatible. Reopen FloBama Occupancy to repair it."
fi
if ! "$NODE" -e 'try{const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const u=new URL(c.apiBase);if(u.protocol!=="https:"||u.username||u.password||!(/^[A-Za-z0-9_-]{43}$/.test(c.token)))process.exit(1)}catch{process.exit(1)}' "$APP/config.json"; then
  rm -f "$APP/VERSION"
  fail "The saved connection settings are invalid. Reopen the app to enter your FloBama OS address and a fresh Occupancy token."
fi
if ! launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  rm -f "$APP/ui.json"
  launchctl bootstrap "gui/$(id -u)" "$PLIST" >>"$LOG" 2>&1 || fail "Could not start the occupancy background client."
fi
wait_for_ui(){
  local tries="$1" candidate
  url=""
  for _ in $(seq 1 "$tries"); do
    if [[ -f "$APP/ui.json" ]]; then
      candidate="$("$NODE" -e 'try{const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.kill(s.pid,0);const u=new URL(s.url);if(u.protocol==="http:"&&u.hostname==="127.0.0.1"&&/^\/[a-f0-9]{64}\/$/.test(u.pathname))process.stdout.write(s.url)}catch{}' "$APP/ui.json")"
      if [[ -n "$candidate" ]] && /usr/bin/curl --noproxy '*' --silent --fail --max-time 1 "$candidate" -o /dev/null; then
        url="$candidate"; return 0
      fi
    fi
    sleep 0.5
  done
  return 1
}
if ! wait_for_ui 20; then
  # This fresh launcher already disarmed the client. A stale/crashed local
  # process may remain registered with launchd; restart once, never loop.
  printf '[%s] Local server unavailable; attempting one disarmed restart.\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" >>"$LOG"
  rm -f "$APP/ui.json" "$APP/armed.json"
  launchctl kickstart -k "gui/$(id -u)/$LABEL" >>"$LOG" 2>&1 || fail "Could not restart the local desktop service."
  wait_for_ui 40 || fail "The local desktop server did not start after a restart. Check error.log and setup.log."
fi
if [[ "$SRC" == "$APP/updates/$version/FloBama Occupancy.app/Contents/Resources/client" ]]; then
  printf '%s\n' "$version" > "$APP/active-release.tmp"
  mv "$APP/active-release.tmp" "$APP/active-release"
fi
"$WINDOW" "$url" >>"$LOG" 2>&1 || fail "The desktop window could not open."
# The user explicitly staged a verified update in the app, then closed its UI.
# Disarm and release the launch lock before chaining into the new launcher.
pending="$(cat "$APP/pending-update" 2>/dev/null || true)"
if [[ "$pending" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  next="$APP/updates/$pending/FloBama Occupancy.app/Contents/MacOS/occupancy-launcher"
  rm -f "$APP/pending-update"
  if [[ -x "$next" && "$pending" != "$version" ]]; then
    # Stop the old updating service before rebuilding. If the new build is
    # canceled or fails, reopening the old installed app can start it cleanly.
    if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
      launchctl bootout "gui/$(id -u)/$LABEL" >>"$LOG" 2>&1 ||
        launchctl kickstart -k "gui/$(id -u)/$LABEL" >>"$LOG" 2>&1 ||
        fail "Could not stop the old client safely. Reopen the app to retry."
    fi
    rm -f "$APP/ui.json"
    cleanup
    trap - EXIT
    FLOBAMA_APPROVED_UPDATE="$pending" exec "$next"
  fi
fi
