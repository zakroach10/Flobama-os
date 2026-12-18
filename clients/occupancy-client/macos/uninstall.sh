#!/bin/bash
set -euo pipefail
APP="$HOME/Library/Application Support/FloBamaOccupancy"
rm -f "$APP/armed.json"
launchctl bootout "gui/$(id -u)/com.flobama.occupancy" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.flobama.occupancy.plist"
echo "Stopped and disarmed. Local configuration retained for reinstall; rotate the token in OS to revoke access."
