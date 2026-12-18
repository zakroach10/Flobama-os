# FloBama OS for Mac

The 0.6.5 candidate includes the venue desktop controls and the Stage Director
rehearsal panel. It contains no occupancy scanning, room counting, or camera
motor commands. Historical scan records are not changed.

Open the FloBama OS app on a Mac with Node 20+ and Apple Command Line Tools.
The optional NDI SDK is needed only for local Stage Director camera previews.
Keep the existing booth Ecamm connection and install only off-show. Do not
install on the separate Video Wall computer for stage rehearsal.

In Stage Director, confirm off-air, discover or enter two stage feeds, and map
each one to its corresponding Ecamm Preview Mode scene. Take is manual and
only works with Ecamm idle in Preview Mode on the same Mac. A click on a
performer draws a session-only tracking marker; it does not move the lens.
No video frames are sent to the server.
