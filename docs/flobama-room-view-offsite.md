# FloBama Room View away from the venue

The booth Mac discovers the opted-in NDI camera locally. Only the Mac needs
access to the camera network. An authenticated FloBama admin on any supported
network opens Room View in the dashboard or Cameras. Browser WebRTC chooses
direct connectivity if available, or short-lived authenticated TURN over
UDP/TCP on restricted networks. The relay forwards encrypted video; neither
the application database nor the relay is used to record footage. There is
no audio, public stream, public camera port, or change to the Mac PTZ block.

## Enable

1. In a View 360-managed Cloudflare account, create a dedicated **Realtime >
   TURN Server** key after confirming billing for that account. Cloudflare
   currently documents 1,000 GB free and $0.05/GB thereafter.
2. In the FloBama OS Vercel project, add the TURN key ID as
   `ROOM_VIEW_TURN_KEY_ID` and its secret as `ROOM_VIEW_TURN_SECRET` to the
   production environment. Never prefix these with NEXT_PUBLIC or paste
   values into chat, git, or screenshots. Deploy after adding both.
3. Update the paired Room View worker on the idle booth Mac. The new worker
   requests a distinct, two-hour credential only for a viewer offer
   advertising relay candidates and assigned to that exact Mac. No inbound
   traffic or router changes are required.
4. Confirm in-house playback first. Then sign in on an iPhone with Wi-Fi
   switched off, open the dashboard, confirm muted inline autoplay (or tap
   Play video if Safari blocked autoplay), check continued playback,
   and background the tab. Reopen with Resume; verify Mac-side PTZ block
   without issuing a movement command. Confirm logged-out access is denied.
5. To turn off off-site access, remove both environment values and redeploy.
   Rotate or revoke the dedicated key separately if credential
   revocation is needed. Revocation at the edge may not be instant.

For a no-camera verification, run the existing connector bench script
`node clients/mac-camera-connector/tests/room-peer-smoke.mjs` with
`ROOM_TEST_VIEWER_ICE` and `ROOM_TEST_BOOTH_ICE` set to separate temporary
ICE server arrays. The viewer is forced to use a relay so local playback
cannot make a broken relay pass. Do not save these values in the repository.
