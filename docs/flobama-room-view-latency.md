# Room View: reduce wait to first picture

User timing on 0.6.19: relay setup 0.9 s, browser candidates 6.5 s, requesting session 1.1 s, waiting for booth answer 10.4 s, answer to first picture 1.4 s. Total 20.3 s from view start. This is one run; device and network conditions were not recorded. It shows no reason to change resolution, buffer, or NDI capture yet.

## Browser candidate pass
Retain the existing full deadline and UDP/TLS coverage. Accept equivalent getStats evidence when the candidate event doesn't expose relay transport. Match each local relay's endpoint and protocol to the outgoing SDP; only send before the deadline after both TURN transports are represented. If evidence is absent or unsupported, use the existing path. Don't report a time improvement until measured with a cold live connection.

## Booth answer: next isolated pass
Measure elapsed local durations from session delivery to TURN issuance, peer answer candidate gathering, and answer submission; avoid logging credentials, SDP, camera addresses, and footage. Browser "waiting for the booth answer" includes booth polling and several network calls, not just the peer's gather. A future [incremental candidate signaling](https://www.rfc-editor.org/rfc/rfc8838.html) candidate should use authenticated single-session updates with bounded writes, capability/version negotiation, and the current full-negotiation fallback. Test direct, UDP relay, TLS relay, reconnect and expired lease with synthetic peers first. Keep NDI capture gated on a connected authorized viewer.

## Off-show confirmation
On the same phone and network, try three fresh starts. Record the on-screen Connection timing from start to first picture and its phase breakdown. Compare to the earlier approximate baseline, not the loading animation.
