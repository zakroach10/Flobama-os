#!/bin/bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo "macOS only"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP="$HOME/Library/Application Support/FloBamaOccupancy"
LABEL="com.flobama.occupancy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
export PATH="$APP/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
NODE="${OCCUPANCY_NODE_BIN:-$(command -v node || true)}"
[[ -x "$NODE" ]] || { echo "Install Node.js 20+ or open the FloBama Occupancy app."; exit 1; }
"$NODE" -e 'if(Number(process.versions.node.split(".")[0])<20)process.exit(1)'
mkdir -p "$APP/client/native" "$APP/client/macos" "$APP/logs" "$HOME/Library/LaunchAgents"
chmod 700 "$APP"
umask 077
touch "$APP/logs/setup.log" "$APP/logs/error.log" "$APP/logs/client.log"
chmod 600 "$APP/logs/setup.log" "$APP/logs/error.log" "$APP/logs/client.log"
# Check dependencies before touching the running service.
xcode-select -p >/dev/null 2>&1 || { echo "Install Apple Command Line Tools first (xcode-select --install)."; exit 1; }
staging="$(mktemp -d "$APP/build.XXXXXX")"
trap 'rm -rf "$staging"' EXIT
if bash "$SRC/native/build.sh" --check; then
  STAGE_NATIVE_OUTPUT="$staging/stage-native" bash "$SRC/native/build.sh" || { rm -f "$staging/stage-native"; echo "NDI helper build failed; desktop-only mode."; }
else
  echo "NDI SDK not installed; Stage Director can be set up later."
fi
bash "$SRC/macos/build-ui.sh" "$staging/desktop-ui"
if [[ ! -f "$APP/config.json" ]]; then
  printf '%s\n' '{"apiBase":"https://flobama-os.vercel.app","runnerPort":4173}' > "$staging/config.json"
fi
# Preserve existing Runner processes and their assets across dashboard upgrades.
# Versioned folders are immutable once placed, including during an NDI repair.
runner_version="$(cat "$SRC/VERSION")"
[[ "$runner_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid FloBama OS version"; exit 1; }
runner_home="$APP/runner-bundles/$runner_version"
if [[ ! -f "$runner_home/index.mjs" && -d "$SRC/runner-bundle" ]]; then
  [[ -f "$SRC/runner-bundle/index.mjs" && -f "$SRC/runner-bundle/node_modules/obs-websocket-js/package.json" &&
    -f "$SRC/runner-bundle/node_modules/bonjour-service/package.json" ]] || { echo "Local Runner bundle missing"; exit 1; }
  mkdir -p "$APP/runner-bundles"
  cp -R "$SRC/runner-bundle" "$staging/runner-bundle"
  mv "$staging/runner-bundle" "$runner_home"
fi
# Store the pending Room View worker separately. The wall upgrade never starts
# a second camera connector or installs its native dependencies.
room_home="$APP/room-worker-bundles/$runner_version"
if [[ ! -d "$room_home" && -d "$SRC/room-worker-bundle" ]]; then
  mkdir -p "$APP/room-worker-bundles"
  cp -R "$SRC/room-worker-bundle" "$staging/room-worker-bundle"
  mv "$staging/room-worker-bundle" "$room_home"
fi
# Upgrade/fresh installation stops only the desktop control service and disarms cameras.
rm -f "$APP/armed.json" "$APP/ui.json"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
cp "$SRC/VERSION" "$SRC/index.mjs" "$SRC/stage-preview.mjs" "$SRC/stage-director.mjs" "$SRC/stage-ecamm.mjs" "$SRC/stage-ui.js" "$SRC/wall-queue.mjs" "$SRC/runner-setup.mjs" "$SRC/managed-runner.mjs" "$SRC/room-worker-settings.mjs" "$SRC/direct-wall.mjs" "$SRC/desktop-session.mjs" "$SRC/venue-desktop.mjs" "$SRC/updater.mjs" "$SRC/local-ui.mjs" "$SRC/local-ui.html" "$SRC/venue-ui.js" "$APP/client/"
rm -f "$APP/client/lib.mjs" "$APP/client/live-monitor.mjs" "$APP/client/macos/arm.mjs" "$APP/client/native/occupancy-native"
if [[ -x "$staging/stage-native" ]]; then
  cp "$staging/stage-native" "$APP/client/native/stage-native"
else
  rm -f "$APP/client/native/stage-native"
fi
WINDOW="$APP/FloBama Occupancy Window.app/Contents"
mkdir -p "$WINDOW/MacOS" "$WINDOW/Resources"
cp "$staging/desktop-ui" "$WINDOW/MacOS/desktop-ui"
cp "$SRC/macos/WindowInfo.plist" "$WINDOW/Info.plist"
cp "$SRC/macos/AppIcon.icns" "$WINDOW/Resources/AppIcon.icns"
/usr/bin/codesign --force --sign - "$APP/FloBama Occupancy Window.app"
if [[ -f "$staging/config.json" ]]; then mv "$staging/config.json" "$APP/config.json"; fi
"$NODE" - "$APP" <<'JS'
const fs=require("node:fs"); const app=process.argv[2], file=app+"/config.json";
const cfg=JSON.parse(fs.readFileSync(file,"utf8"));
cfg.nativePath=app+"/client/native/stage-native";
cfg.interlockPath=app+"/armed.json";
fs.writeFileSync(file+".tmp",JSON.stringify(cfg,null,2),{mode:0o600});
fs.renameSync(file+".tmp",file);
JS
chmod 600 "$APP/config.json"
"$NODE" - "$NODE" "$APP" "$PLIST" <<'JS'
const fs=require("node:fs"); const [node,app,plist]=process.argv.slice(2);
const esc=s=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const str=s=>"<string>"+esc(s)+"</string>";
fs.writeFileSync(plist,`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${str("com.flobama.occupancy")}
<key>AssociatedBundleIdentifiers</key><array>${str("com.flobama.occupancy.window")}</array>
<key>ProgramArguments</key><array>${[node,app+"/client/index.mjs",app+"/config.json"].map(str).join("")}</array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key>${str(app+"/logs/client.log")}
<key>StandardErrorPath</key>${str(app+"/logs/error.log")}
</dict></plist>`);
JS
plutil -lint "$PLIST"
printf '%s\n' "$NODE" > "$APP/node-path"
launchctl bootstrap "gui/$(id -u)" "$PLIST"
cp "$SRC/VERSION" "$APP/VERSION"
echo "Installed FloBama OS desktop client (DISARMED)."
