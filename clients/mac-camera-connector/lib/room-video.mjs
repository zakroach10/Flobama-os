// Video-only peer core. No relay server, DB writes, audio, or media storage
// is owned by this module. A session-scoped NDI producer supplies in-memory I420.
const MAX_SDP_BYTES = 48_000;
const MAX_LEASE_MS = 65_000;
const FRAME_INTERVAL_MS = 1000 / 30;

export function isRoomVideoOffer(sdp) {
  if (typeof sdp !== "string" || Buffer.byteLength(sdp) > MAX_SDP_BYTES || !sdp.startsWith("v=0")) return false;
  const sections = sdp.split(/\r?\nm=/);
  return sections.length === 2 && /^video \d+ UDP\/TLS\/RTP\/SAVPF /.test(sections[1]) &&
    /^a=recvonly\s*$/m.test(sections[1]) && !/^a=(sendrecv|sendonly|inactive)\s*$/m.test(sections[1]);
}

function waitForIce(peer, signal, timeoutMs, allowEarlyRelayPair) {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const relays = new Set();
    const cleanup = () => {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", onIce);
      peer.removeEventListener("icecandidate", onCandidate);
      signal.removeEventListener("abort", abort);
    };
    const finish = () => { cleanup(); resolve(); };
    const onIce = () => { if (peer.iceGatheringState === "complete") finish(); };
    const onCandidate = ({ candidate }) => {
      // Both transports must already be in the answer. Unsupported native
      // implementations, a single relay, and LAN-only sessions keep the full wait.
      if (candidate?.type !== "relay" || !candidate.relayProtocol ||
          !candidate.candidate || !peer.localDescription?.sdp.includes(candidate.candidate)) return;
      relays.add(candidate.relayProtocol);
      if (relays.has("udp") && relays.has("tls")) finish();
    };
    const abort = () => { cleanup(); reject(new Error("Room View session closed.")); };
    const timer = setTimeout(finish, timeoutMs);
    peer.addEventListener("icegatheringstatechange", onIce);
    if (allowEarlyRelayPair) peer.addEventListener("icecandidate", onCandidate);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else onIce();
  });
}

export async function createRoomVideoPeer({
  rtc, offerSdp, iceServers = [], openFrames, leaseMs, iceTimeoutMs = 6000, onClose = () => {}, now = () => performance.now(),
}) {
  if (!isRoomVideoOffer(offerSdp)) throw new Error("Expected a single receive-only video offer.");
  if (!(leaseMs > 0 && leaseMs <= MAX_LEASE_MS)) throw new Error("Invalid viewer lease.");
  const peer = new rtc.RTCPeerConnection({ iceServers });
  const source = new rtc.nonstandard.RTCVideoSource();
  const track = source.createTrack();
  const abort = new AbortController();
  let lease, pumping = false, lastFrameAt = -Infinity, releaseFrames;

  const close = (reason = "closed") => {
    if (abort.signal.aborted) return;
    abort.abort();
    clearTimeout(lease);
    try { releaseFrames?.(); } finally {
      track.stop();
      peer.close();
      onClose(reason);
    }
  };
  const renew = (duration) => {
    if (abort.signal.aborted || !(duration > 0 && duration <= MAX_LEASE_MS)) return false;
    clearTimeout(lease);
    lease = setTimeout(() => close("Viewer lease expired."), duration);
    return true;
  };
  const acceptFrame = ({ width, height, data }) => {
    if (abort.signal.aborted || peer.connectionState !== "connected" ||
        !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 2 || height < 2 || width > 1280 || height > 720 || width % 2 || height % 2 ||
        !(data instanceof Uint8Array) || data.byteLength !== width * height * 1.5) return;
    const stamp = now();
    if (stamp - lastFrameAt < FRAME_INTERVAL_MS - 1) return;
    lastFrameAt = stamp;
    try { source.onFrame({ width, height, data }); } catch { close("Invalid video frame."); }
  };
  const syncConnection = async () => {
    if (abort.signal.aborted) return;
    if (["failed", "closed", "disconnected"].includes(peer.connectionState)) {
      close("Viewer disconnected.");
      return;
    }
    if (peer.connectionState !== "connected" || pumping) return;
    pumping = true;
    try {
      const release = await openFrames({ signal: abort.signal, onFrame: acceptFrame });
      if (abort.signal.aborted) release?.();
      else releaseFrames = release;
    } catch {
      close("Camera feed unavailable.");
    }
  };
  renew(leaseMs);
  peer.addEventListener("connectionstatechange", () => { void syncConnection(); });
  try {
    await peer.setRemoteDescription({ type: "offer", sdp: offerSdp });
    peer.addTrack(track);
    await peer.setLocalDescription(await peer.createAnswer());
    await waitForIce(peer, abort.signal, iceTimeoutMs, iceServers.length > 0);
    if (abort.signal.aborted || !peer.localDescription?.sdp || !/^a=candidate:/m.test(peer.localDescription.sdp)) throw new Error("WebRTC answer unavailable.");
    return { answerSdp: peer.localDescription.sdp, close, renew };
  } catch (error) {
    close("Could not establish Room View.");
    throw error;
  }
}
