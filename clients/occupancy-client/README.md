# FloBama OS 0.5.9 — Mac desktop

## Install and open
1. Download **FloBama-OS-Mac.zip** from FloBama OS Settings, unzip, and open **FloBama OS.app**. Existing Occupancy 0.3.2 installations can use the in-app updater; their legacy filenames and settings are retained for compatibility.
2. The first launch requires Apple Command Line Tools and Node.js 20+. Follow the setup prompts; the launcher uses a compatible installed runtime or offers a verified Node download. This privately distributed launcher is not notarized. Only approve it if obtained from your trusted FloBama OS deployment.
3. Sign in once using your FloBama OS staff email/password. Sign in from the native Mac form; the refresh credential is stored in macOS Keychain and the session is renewed while valid. Upgrading from 0.4.1 requires one new sign-in. Sign out explicitly to switch accounts. Role and menu access are rechecked regularly; a revoked or invalid session still locks local camera operations. Shared station PIN kiosks retain their normal separate idle lock.
4. The desktop opens the **Venue overview**. LED Wall, Server Station, Media Uploads, Cameras and Production are bundled desktop panels, not embedded website pages. They call a fixed, staff-authorized venue API. Cameras and account administration currently expose read-only status; advanced controls remain on the web. The existing Local Runner and OBS/Ecamm remain separate and must be running for their respective controls. The local status tiles report connections, not recording safety.
5. Use **Venue overview** in the sidebar to return to the desktop dashboard. Existing server permissions, staff PINs and wall restrictions are unchanged. The upload workflow is the existing Server Station library: choose a JPG/PNG/WebP photo from your Mac, then select Set on Wall; the existing guest QR upload also remains available. Files use the existing cloud storage/Runner pipeline; no separate LAN-only uploader or new file-sharing service is installed.
6. Optional Occupancy: open **Occupancy** and click **Pair Occupancy**. Generate or rotate its dedicated client token in the site at Cameras → Live Occupancy. Paste it there, not into the normal venue login. The app starts disarmed and camera movement requires independent permission.
7. If the NDI SDK is missing, open Desktop Settings → **Set up / repair NDI**, install or locate the official NDI SDK for Apple and reopen the app if prompted. The SDK is not bundled or required for the other desktop controls. Allow local network access when requested.
8. In the OS dashboard choose the camera, Ecamm Local Runner, two or three existing wide-shot presets and a known safe return preset. Validate distinct physical zones and crop boundaries. Only after testing and isolating other PTZ controllers, enable cloud scans, then explicitly arm the app for a limited duration. Click **Scan Now**. Scans remain blocked unless the existing interlocks authorize them.
9. Disable Scans disarms the client. Disable Occupancy turns off the module entirely; opening another venue-control module disarms and stops live AI. Wait for any active scan to finish canceling before controlling cameras elsewhere. Reopening the desktop or installing updates never automatically arms it.

The service starts at login but requires a recently open desktop for scans. Logs stay in ~/Library/Application Support/FloBamaOccupancy/logs (the old directory is retained on purpose). Use Connection & Logs to reveal it in Finder. Uninstall using the included macos/uninstall.sh.

## LED Wall and Local Runner setup

Accounts with LED Wall access land on the Live dashboard at sign-in. They can still switch to Overview from the sidebar. This navigation does not take a cue, start playback, or enable 3DTV output.
- The LED Wall page reads the actual Runner schedule, showing cached image previews where available and the estimated current/next slot. It is not an OBS program monitor; cloud Audience Interactor, timers, hosted effects and temporary overrides can supersede the rotation. The media cache panel reports the existing Runner’s storage and download activity; queue cards distinguish local files from online streams and OBS scenes. The full approved-library prefetch and native program monitor are planned separately. Use the in-app visual library, preview, TAKE TO WALL, playlist editor and house playlist actions to make authorized changes. A server acknowledgement is not confirmation of physical wall output. Remote operator Macs do not need their own Local Runner.
- Admins with Screens permission can open Desktop Settings → LED Wall · Local Runner setup. Load existing settings, enter OBS host/port/password (blank retains stored password), and enter a fresh eight-character LED Local Runner code only for initial pairing or replacement. Generate the code under Screens → Display devices. Credentials are stored privately in the existing Runner settings file. No automatic restart; stop the Runner outside show time before saving, then open the separately installed app.
- Native Syphon output, exact live output preview and cloud takeover rendering parity are future roadmap work. Keep the production browser source in OBS for now.

## Live AI monitor (no zones needed)
- In the desktop app choose any registered physical NDI camera and click **Start Live AI**. The passive receiver displays genuine NDI video frames with green person-detection dots and the current camera-view count. Choose 2, 5 (default), or 8 target updates per second based on Mac performance. The actual rate depends on the camera, network and Vision processing. The dots are recalculated from each frame; the app does not assign persistent identity or perform facial recognition.
- Live AI does not move the camera and does not require enabling PTZ scans. Missing Ecamm or Local Runner status no longer blocks stationary, read-only preview. Known recording/streaming locally or in fresh cloud telemetry, a disconnected app window, missing NDI helper, or denied camera access pauses live AI. PTZ scans (including scan preview) still require verified idle Ecamm. Click **Stop Live AI** to turn off the passive monitor separately.
- A room scan switches the monitor to the configured PTZ camera while it pans through its calibrated presets. The live count updates for the current view; the **Current room scan subtotal** retains counts for completed distinct zones. Three fresh live detections from each settled zone are used for the actual median where available. If live frames are unavailable, the dedicated guarded capture is used and the live view briefly pauses to avoid duplicate inference. A canceled scan never publishes a final total.
- Do not sum every live video frame: people may be visible in several shots. The full-room estimate still needs manually validated non-overlapping zones and existing safe preset IDs. For one stationary wide shot, simply use Live AI without configuring zones.
- The live frames and overlays are private to the local Mac process; they never go to Supabase, FloBama OS or an external AI service.

## In-app updates
- Once version 0.3.2 or later is installed, click **Updates → Check for Updates → Install & Restart** on newer releases. The client uses the fixed production HTTPS site, verifies the release SHA-256 and version, stages the complete app privately, disarms and restarts through the installer. No credentials are sent to the update endpoint. Updates require explicit approval, are not automatic or notarized, and never downgrade a newer installed release.
- If installation requires Apple Command Line Tools, follow the installer prompts. Do not enable scanning until venue safeguards are verified. A release that fails to stage leaves the current installation in place.

## Connection troubleshooting
- Click **Connection & Logs** in the desktop window to see the exact server error, copy a token-free diagnostic summary or open the real logs folder in Finder. The app menu also has **Open Logs**. Startup failure alerts include an **Open Logs** button.
- In Finder, press Command–Shift–G and paste `~/Library/Application Support/FloBamaOccupancy/logs`. The launcher creates setup.log, error.log and client.log before installing. These logs are local, not uploaded. Never share your config.json or client token.
- HTTP 401 means credentials are missing or invalid: generate a new dedicated Occupancy token and reconnect. HTTP 503 identifies the specific server/database/settings problem when available. If the local dashboard cannot start, reopen the app; the launcher verifies the loopback server and attempts a single disarmed restart if needed.
- Unarmed startup and authentication can wait up to 12 seconds for a cold server. PTZ permits and live AI authorization retain the tighter timeout and fail-closed safety.

## Safety and data
- Each hardware action requires a local arm, freshly open desktop window, server permission, fresh idle Ecamm status, no active camera leases or recent commands, unchanged settings and active run claim. The native process waits for a fresh permit before recalling a preset. Unknown or disconnected states block movement. A movement already sent to hardware may take time to stop; cancellation does not issue conflicting return/stop commands.
- NDI does not provide a reliable universal external-controller ownership signal. Isolate third-party controllers before locally enabling scans. Verify Ecamm idle, recording-only, streaming, paused recording and disconnected states against the actual Mac before using scans. The local and cloud safeguards are not a certified real-time hardware interlock.
- The native helper captures three frames for each wide-shot zone using Apple Vision person detections and displays the actual median-count image. Preview images and dot positions are kept in local process memory only, served over a private loopback session and discarded on restart. Only aggregated zone counts are sent to FloBama OS. No facial recognition, image uploads or personally identifying record is created.
- Occlusion, low light, distance and movement between shots affect accuracy. Crop boundaries must avoid double counting. Estimates include visible staff and customers; never use them as official fire-code counts.
- Native AppKit, Keychain, NDI and bundled panel components must be built and tested on macOS. Test camera preset numbers, zone boundaries, the safe return, actual counts, client reconnect, closing the window, manual takeover, Ecamm recording, Wi-Fi loss and the server's master disable before enabling automatic scanning.


### Local Runner preview

On the Mac running Local Runner, **LED Wall → Live → Live production** shows
the Runner's active cached image or a muted cached video. No OBS or Syphon
setup is required for those assets. The preview follows the Runner's plan;
it does not capture HDMI output or confirm the physical wall is displaying it.
OBS-only scenes, YouTube, performance recordings and overlays are not reproduced.
An explicitly selected, fresh Syphon feed still takes priority. The preview
does not send Runner or OBS commands and stops when you leave the pane.



## Built-in Local Runner on the wall Mac

Go to **Settings → Local Runner setup → Start Local Runner** and confirm only when it is safe for wall playback to resume. The packaged desktop app (not the CLI folder) includes the existing Runner engine and its dependencies, reusing this Mac’s pairing, cache and OBS settings. Pair first in Settings if needed. The Runner binds only to the configured loopback port. For the dedicated wall Mac, **Settings → Direct LED output (no OBS) → Open 3DTV at startup** also starts the paired Runner when needed after authorized sign-in and opens the current wall schedule fullscreen. An automatic Runner starts in playback-only mode, with no OBS/Ecamm connections or queued broadcast commands. No other station starts the Runner by default.

If another Runner is active, FloBama OS uses it without restarting it. Do not also launch the old standalone Runner while the built-in Runner owns the port: the old launcher may stop a process it finds on that port. Closing the dashboard does not stop playback. To deliberately stop an integrated process outside show hours, locate its versioned `runner-bundles` entry in Activity Monitor; its output is in `runner.log` under Connection & Logs. No OBS scene setup, streaming configuration or cache is migrated.
