# FloBama OS: read-only Syphon program monitor

This candidate **receives** a Mac-local video surface for the large LED Wall
monitor. It is not a Syphon output renderer, does not send any OBS commands,
and does not change the Runner, scenes, projectors, or the existing browser
source. Cue selection and graphics previews remain below the monitor.

## Booth prerequisites (do not change an active show)

1. A Metal-capable Syphon framework is required at
   `/Library/Frameworks/Syphon.framework`, provisioned by the Mac administrator.
   The optional dependency can be built with Xcode from official
   [Syphon Framework source](https://github.com/Syphon/Syphon-Framework/tree/f4761677a45b8034a3c2069ec0f3d2553da81fba).
   The historical SDK 5 release does **not** contain the Metal client headers.
   FloBama OS does not fetch or install the framework itself.
   On a separate build Mac with full Xcode, run
   `bash clients/occupancy-client/macos/build-syphon-framework.sh <empty output directory>`
   to build the pinned source and retain its license. The administrator can
   review and provision that framework on the booth Mac off show hours.
2. A compatible publisher must already be emitting the intended LED program
   on **the same Mac**, verified by the venue operator. Syphon is local video
   sharing, not a network preview from another Mac. Do not assume a given
   OBS version includes a Syphon output plugin. Do not change OBS routing
   or enable a plugin without a separate off-show validation.
3. From LED Wall → Find Syphon feed, choose the intended application/output
   and click Monitor. Confirm the monitor matches program, not OBS Studio
   Mode preview. Inspect direction, colors and aspect. Click Stop monitor;
   the wall must not change. Test loss of publisher and sign-out as well.

The monitor only marks a frame live after receiving one. Missing, stale, or
disconnected frames fall back to labeled schedule/selected media; no audio,
recording, cloud upload, storage or screen-capture permission is used. The
first pass uses a capped 640×360 local still at about 2.5 frames per second
for visibility, not broadcast-quality latency. An authorized operator can
explicitly select a local publisher only in the bundled screen UI. Leaving
the wall view, stopping preview or losing the session releases the client.

## Still separate

Native Syphon **publishing** (a parallel renderer for visuals, timing and
interactive/cloud overlays), transport commands and proof of the physical
output are future validation work. Keep OBS and Local Runner output as-is
until separately validated with a venue operator.
