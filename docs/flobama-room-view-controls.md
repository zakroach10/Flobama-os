# Room View: camera names and named presets

**Camera setup** on the Cameras page contains the Mac connector, pairing,
inventory and the selected camera’s display name. An admin can rename a camera
for FloBama OS without changing the NDI name, source key or connector settings.
The original name is shown in setup. Both Cameras and the admin dashboard use
the same display name.

A named Room View preset links to a **known existing camera slot** (0–99).
The name lives in FloBama OS only. Link a slot, give it a name, then open that
camera’s Live View and press the named preset to recall it. Only link slots
you have confirmed on the intended physical camera. Unlinking a preset removes
the button in FloBama OS, not the preset on the camera or in Ecamm.

The NDI receiver can recall preset slots but does not enumerate which slots are
occupied. Consequently Room View has no "save current" control or hardware
slot write. A click is explicit, uses the selected live camera, and requires the
booth Mac to allow external control. The Mac helper acknowledges camera
acceptance, not that the camera reached the expected framing.

## Release requirements

1. Apply the additive `20261219203000_camera_view_labels.sql` migration. It
   creates a venue-scoped metadata table with authenticated member reads and admin
   writes. The Cameras page and dashboard still display hardware names if the
   table is not yet available.
2. For Room View recall, update the booth's Room View worker to the release
   containing the recall support. Follow the bundled `Start-Room-View.command`
   procedure on the booth Mac with the official NDI SDK. Without that capability,
   linking a label doesn't expose a recall button.
3. Outside an active performance or recording, test with a previously confirmed
   slot: verify the reported NDI source is unchanged after renaming, the display
   name matches on both surfaces, one click recalls the intended shot, and
   closing Live View or disabling external controls prevents recall. Unlink it
   to verify that only the app label is affected. Test on an idle non-program
   camera, not the LED wall Mac.

Do not drop the metadata table as part of a web or connector rollback; leaving
it in place preserves display names and links while older code ignores it.

The web dashboard autoplays the selected ready, muted Room View camera only in
a visible tab. Collapsing the card or hiding the tab closes the viewer. One
hour without interaction pauses playback until Resume. Neither viewing nor
autoplay enables the Mac's external-movement switch.

Room View keeps one outstanding manual movement request. A newer press can
replace an unsent direction while it is still fresh; release drops unsent
directions and prioritizes Stop. Delayed gestures also expire at the connector
based on when the button was pressed, not when the server queued the command.
