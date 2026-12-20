# Direct LED output when OBS is unavailable

On the wall Mac, make sure the **paired FloBama Local Runner** is running.
In FloBama OS choose **Settings → Direct LED output (no OBS)**, select the
extended display attached to the wall, and choose **Open LED player**.
Confirm the display name before opening. Mirrored displays are not offered
as targets. To opt in to automatic output, select the extended **3DTV** and
click **Open 3DTV at startup**. The app remembers that display on this Mac and
tries once after an authorized sign-in on subsequent launches. With a saved
admin session this sign-in is automatic when online. If the paired Runner
is not running, the app starts its bundled engine in direct-playback mode
and waits briefly for its player. It uses the existing cache and the
scheduled ad or rotation, without changing what is scheduled. If no playable
ad is cached, playback depends on the current schedule and media download.

Startup is only for the saved, extended 3DTV. It skips if the display is
absent, mirrored or primary, if OBS or Ecamm is open on the wall Mac or
reported connected by the Runner, or if the Runner is in performance mode.
It does not replace an existing Runner, a legacy login service, or a
process holding the port, and does not fall back to another display.
A Runner started this way does not connect to OBS or Ecamm or execute
queued broadcast/performance commands. Manual **Start Local Runner** and
standalone Runner startup keep their existing behavior. Use **Turn off 3DTV
startup** to disable this on future launches.

The app does not add itself to macOS Login Items. If it is already a
Login Item on the wall Mac, this follows the same authorized launch flow
after macOS login. Test it off-show before relying on it. The extended
display player fills 3DTV above the menu bar and Dock without changing
system-wide settings or hiding the operator display's menu bar.

The window displays the existing local Runner player; it does not require an
OBS connection or a Syphon feed. Close it with **Escape** while it has focus,
or **Close LED player** in Settings. Disconnecting the chosen display closes
the player rather than moving it onto another screen. A temporary cloud outage
does not close the opened local player; it can use content cached by the Runner.
A sign-out or revoked access closes direct output.

This is an alternate display path for media, rotations and timers handled by
the Runner's browser player. It does **not** reproduce OBS-only scenes,
camera mixes, OBS-managed graphics/overlays, or recording and streaming.
Verify YouTube playback, audio routing and visual dimensions off show hours.
Do not run both output paths on the same display. Opening the window does not change OBS settings, the Runner pairing or hardware settings.

The dashboard’s muted Local Runner preview can follow the actual video playhead
of the FloBama OS direct player on this Mac. Without that window it estimates
rotation timing from the Runner’s schedule; it is not an OBS or physical-wall
capture. A configured Syphon source still takes precedence.

## Room Cam: direct PTZ (separate from LED output)

On the booth Mac, install the current FloBama OS update, then open **Settings → Cameras & Room View** and update the paired **Room View worker**. Leave the existing NDI source and pairing in place. When the booth is idle, open Room Cam from a phone on cellular and select **Enable fast controls** to claim the usual camera control lease. The booth's external-controls switch and the existing owner takeover rules still apply. Pan, tilt and zoom use the live peer, without a command write per gesture. Named preset recalls still use the server. Older paired workers continue to use the ordinary control path.

Check one short pan and zoom, then release and verify there is no delayed motion. An observer should record when the camera starts physically moving, separately from when movement appears in the phone picture. Also verify lockout with External Controls off, closing the viewer, and a disconnected viewer; do not interrupt an active performance, recording or broadcast.
