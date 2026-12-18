# Direct LED output when OBS is unavailable

On the wall Mac, make sure the **paired FloBama Local Runner** is running.
In FloBama OS choose **Settings → Direct LED output (no OBS)**, select the
extended display attached to the wall, and choose **Open LED player**.
Confirm the display name before opening. No output opens at install, login,
or on display reconnect. Mirrored displays are not offered as targets.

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
Do not run both output paths on the same display. No OBS, Local Runner or
hardware settings are changed by opening the window.
