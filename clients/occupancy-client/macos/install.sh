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
  OCCUPANCY_NATIVE_OUTPUT="$staging/occupancy-native" bash "$SRC/native/build.sh" || { rm -f "$staging/occupancy-native"; echo "NDI helper build failed; desktop-only mode."; }
else
  echo "NDI SDK not installed; occupancy can be set up later."
fi
bash "$SRC/macos/build-ui.sh" "$staging/desktop-ui"
if [[ "${1:-}" == "--configure" ]]; then
  umask 077
  read -r -p "FloBama OS HTTPS address: " BASE
  read -r -s -p "Independent Occupancy token: " TOKEN; echo
  printf '%s\n%s\n' "$BASE" "$TOKEN" | "$NODE" -e '
    const fs=require("node:fs");
    const [apiBase,token]=fs.readFileSync(0,"utf8").split("\n").map(v=>v.trim());
    let url;try{url=new URL(apiBase)}catch{throw Error("Invalid HTTPS address")}
    if(url.protocol!=="https:"||url.username||url.password||!(/^[A-Za-z0-9_-]{43}$/.test(token)))throw Error("Invalid URL or token");
    fs.writeFileSync(process.argv[1],JSON.stringify({apiBase:url.origin,token,occupancyEnabled:true},null,2),{mode:0o600});' "$staging/config.json"
  unset TOKEN
elif [[ ! -f "$APP/config.json" ]]; then
  printf '%s\n' '{"apiBase":"https://flobama-os.vercel.app","token":"","occupancyEnabled":false}' > "$staging/config.json"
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
# Upgrade/fresh installation stops only the desktop control service and disarms cameras.
rm -f "$APP/armed.json" "$APP/ui.json"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
cp "$SRC/VERSION" "$SRC/index.mjs" "$SRC/lib.mjs" "$SRC/live-monitor.mjs" "$SRC/wall-queue.mjs" "$SRC/runner-setup.mjs" "$SRC/managed-runner.mjs" "$SRC/direct-wall.mjs" "$SRC/desktop-session.mjs" "$SRC/venue-desktop.mjs" "$SRC/updater.mjs" "$SRC/local-ui.mjs" "$SRC/local-ui.html" "$SRC/venue-ui.js" "$APP/client/"
cp "$SRC/macos/arm.mjs" "$APP/client/macos/"
if [[ -x "$staging/occupancy-native" ]]; then
  cp "$staging/occupancy-native" "$APP/client/native/occupancy-native"
else
  rm -f "$APP/client/native/occupancy-native"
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
cfg.nativePath=app+"/client/native/occupancy-native";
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
