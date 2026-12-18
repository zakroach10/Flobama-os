#!/bin/bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo "macOS only"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP="$HOME/Library/Application Support/FloBamaOccupancy"
NODE="$(command -v node)"
[[ -n "$NODE" ]] || { echo "Install Node.js 20+ first"; exit 1; }
"$NODE" -e 'if(Number(process.versions.node.split(".")[0])<20)process.exit(1)'
bash "$SRC/native/build.sh"
mkdir -p "$APP/client" "$APP/logs" "$HOME/Library/LaunchAgents"
chmod 700 "$APP"
LABEL="com.flobama.occupancy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
cp "$SRC/index.mjs" "$SRC/lib.mjs" "$APP/client/"
mkdir -p "$APP/client/native" "$APP/client/macos"
cp "$SRC/native/occupancy-native" "$APP/client/native/"
cp "$SRC/macos/arm.mjs" "$APP/client/macos/"
# Disarm on every install/update; never silently inherit permission to move cameras.
rm -f "$APP/armed.json"
if [[ ! -f "$APP/config.json" ]]; then
  umask 077
  read -r -p "FloBama OS HTTPS origin: " BASE
  read -r -s -p "Independent Occupancy token: " TOKEN; echo
  # Supply credentials via stdin rather than command-line arguments.
  printf '%s\n%s\n' "$BASE" "$TOKEN" | "$NODE" -e '
    const fs=require("node:fs");const [apiBase,token]=fs.readFileSync(0,"utf8").split("\n");if(!/^https:\/\//.test(apiBase)||!(/^[A-Za-z0-9_-]{43}$/.test(token)))throw Error("Invalid URL or token");
    fs.writeFileSync(process.argv[1],JSON.stringify({apiBase,token},null,2),{mode:0o600});' "$APP/config.json"
  unset TOKEN
fi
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
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed independent occupancy client (DISARMED). See README for calibration and arming."
