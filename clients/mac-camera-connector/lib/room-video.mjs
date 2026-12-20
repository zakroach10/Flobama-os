import { DIRECT_PTZ_LABEL } from "./room-direct-ptz.mjs";
// Room View peer. NDI supplies in-memory I420; the optional locally selected
// input supplies 10 ms PCM frames. Nothing is recorded.
const MAX_SDP_BYTES = 48_000;
const MAX_LEASE_MS = 65_000;
const FRAME_INTERVAL_MS = 1000 / 30;

export function isRoomVideoOffer(sdp) {
  if (typeof sdp !== "string" || Buffer.byteLength(sdp) > MAX_SDP_BYTES || !sdp.startsWith("v=0")) return false;
  const sections = sdp.split(/\r?\nm=/).slice(1);
  if (!sections.length || sections.length > 3) return false;
  const video = sections.shift();
  if (!/^video \d+ UDP\/TLS\/RTP\/SAVPF /.test(video)) return false;
  const audio = sections[0]?.startsWith("audio ") ? sections.shift() : undefined;
  if (audio && !/^audio \d+ UDP\/TLS\/RTP\/SAVPF /.test(audio)) return false;
  if (sections.length && (sections.length !== 1 || !roomOfferIncludesDirectPtz(sdp))) return false;
  return [video, ...(audio ? [audio] : [])].every(section =>
    /^a=recvonly[\t ]*\r?$/m.test(section) && !/^a=(sendrecv|sendonly|inactive)[\t ]*\r?$/m.test(section));
}

export function roomOfferIncludesDirectPtz(sdp) {
  return sdp.split(/\r?\nm=/).slice(1).some(section =>
    /^application \d+ UDP\/DTLS\/SCTP webrtc-datachannel[\t ]*(?:\r?\n|$)/.test(section) && /^a=sctp-port:5000\r?$/m.test(section));
}

export function roomOfferIncludesAudio(sdp) {
  return /^m=audio /m.test(sdp);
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
  rtc, offerSdp, iceServers = [], openFrames, openAudio, openPtz, leaseMs, iceTimeoutMs = 6000, onClose = () => {}, now = () => performance.now(),
}) {
  if (!isRoomVideoOffer(offerSdp)) throw new Error("Expected receive-only Room View media.");
  if (!(leaseMs > 0 && leaseMs <= MAX_LEASE_MS)) throw new Error("Invalid viewer lease.");
  const peer = new rtc.RTCPeerConnection({ iceServers });
  const source = new rtc.nonstandard.RTCVideoSource();
  const track = source.createTrack();
  const audioSource = openAudio && roomOfferIncludesAudio(offerSdp) && rtc.nonstandard.RTCAudioSource
    ? new rtc.nonstandard.RTCAudioSource() : null;
  const audioTrack = audioSource?.createTrack();
  const abort = new AbortController();
  let releasePtz, lease, pumping = false, lastFrameAt = -Infinity, releaseFrames, releaseAudio;

  const close = (reason = "closed") => {
    if (abort.signal.aborted) return;
    abort.abort();
    clearTimeout(lease);
    try { releaseFrames?.(); } finally {
      releasePtz?.();
      releaseAudio?.();
      audioTrack?.stop();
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
    if (audioSource && audioTrack) {
      try {
        releaseAudio = openAudio({ signal: abort.signal,
          onData(data) {
            if (abort.signal.aborted) return;
            try { audioSource.onData(data); } catch { releaseAudio?.(); }
          },
          onExit() {
            audioTrack.stop();
          },
        });
      } catch { audioTrack.stop(); }
    }
    try {
      const release = await openFrames({ signal: abort.signal, onFrame: acceptFrame });
      if (abort.signal.aborted) release?.();
      else releaseFrames = release;
    } catch {
      close("Camera feed unavailable.");
    }
  };
  peer.addEventListener("datachannel", ({channel}) => {
    if (abort.signal.aborted || releasePtz || !openPtz || channel.label !== DIRECT_PTZ_LABEL ||
        channel.ordered !== false || channel.maxRetransmits !== 0) {
      channel.close();
      return;
    }
    releasePtz = openPtz(channel);
  });
  renew(leaseMs);
  peer.addEventListener("connectionstatechange", () => { void syncConnection(); });
  try {
    await peer.setRemoteDescription({ type: "offer", sdp: offerSdp });
    if (audioTrack) {
      const group = new rtc.MediaStream();
      peer.addTrack(track, group);
      peer.addTrack(audioTrack, group);
    } else {
      peer.addTrack(track);
    }
    await peer.setLocalDescription(await peer.createAnswer());
    await waitForIce(peer, abort.signal, iceTimeoutMs, iceServers.length > 0);
    if (abort.signal.aborted || !peer.localDescription?.sdp || !/^a=candidate:/m.test(peer.localDescription.sdp)) throw new Error("WebRTC answer unavailable.");
    return { answerSdp: peer.localDescription.sdp, close, renew };
  } catch (error) {
    close("Could not establish Room View.");
    throw error;
  }
}
