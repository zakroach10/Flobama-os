import { createRoomVideoPeer, roomOfferIncludesDirectPtz } from "./room-video.mjs";
import { openRoomNdiFrames } from "./room-ndi.mjs";

const MAX_SERVER_LEASE = 65_000;

// Owned by the authenticated venue connector. A successful sync provides the
// complete current lease list; callers must not feed arbitrary browser input in.
export function createRoomMediaWorker({
  rtc, nativePath, openAudio, openPtz, selectApprovedSource, onStatus, resolveIce = async () => [],
  peerFactory = createRoomVideoPeer, openNdi = openRoomNdiFrames, localSourceAddress = () => null, now = () => Date.now(),
}) {
  let active;
  function stop() {
    const old = active;
    active = undefined;
    old?.peer?.close();
  }

  function sync(sessions) {
    const eligible = sessions.filter((entry) => {
      const delta = Date.parse(entry.expiresAt) - now();
      return entry.mode === "webrtc" && ["requested", "active"].includes(entry.status) &&
        typeof entry.id === "string" && typeof entry.offerSdp === "string" &&
        delta > 0 && delta <= MAX_SERVER_LEASE && Boolean(selectApprovedSource(entry.sourceKey));
    });
    if (active && !eligible.some((e) => e.id === active.id && e.sourceKey === active.sourceKey && e.offerSdp === active.offerSdp)) stop();
    if (active) {
      const entry = eligible.find((e) => e.id === active.id);
      active.peer?.renew(Date.parse(entry.expiresAt) - now());
      return;
    }
    // One preview until the loaded two-camera test proves the Mac has headroom.
    const entry = eligible[0];
    if (!entry || entry.status !== "requested") return;
    const exactSource = selectApprovedSource(entry.sourceKey);
    const current = { id: entry.id, sourceKey: entry.sourceKey, offerSdp: entry.offerSdp, peer: null };
    active = current;
    const fail = (reason) => {
      if (active !== current) return;
      stop();
      onStatus({ sessionId: entry.id, status: "failed", error: reason });
    };
    void (async () => {
      const wantsRelay = /^a=candidate:[^\r\n]* typ relay(?:\s|$)/m.test(entry.offerSdp);
      const iceServers = wantsRelay ? await resolveIce(entry.id) : [];
      if (active !== current) return null;
      return peerFactory({
        iceServers,
        rtc,
        openAudio: openAudio?.(),
        openPtz: openPtz && roomOfferIncludesDirectPtz(entry.offerSdp) ? channel => openPtz(entry.id, exactSource, channel) : undefined,
        offerSdp: entry.offerSdp,
        leaseMs: Date.parse(entry.expiresAt) - now(),
        openFrames({ signal, onFrame }) {
          // Recheck binding at capture time. A vanished or ambiguous feed
          // must never fall through to a different camera.
          if (active !== current || selectApprovedSource(entry.sourceKey) !== exactSource) {
            throw new Error("The approved camera is no longer available.");
          }
          return openNdi({ nativePath, exactSource, cachedAddress: localSourceAddress(exactSource), signal, onFrame, onExit: fail });
        },
        onClose(reason) { fail(reason); },
      });
    })().then((peer) => {
      if (!peer) return;
      if (active !== current) { peer.close(); return; }
      current.peer = peer;
      onStatus({ sessionId: entry.id, status: "active", answerSdp: peer.answerSdp });
    }).catch(() => fail("Could not establish Room View video."));
  }
  return { sync, stop, directPtz: () => Boolean(active?.peer && roomOfferIncludesDirectPtz(active.offerSdp)), activeSession: () => active?.peer ? active.id : null, activeSource: () => active?.peer ? selectApprovedSource(active.sourceKey) : null };
}
