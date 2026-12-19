/** Client-only peer for explicit Room View sessions. The caller owns the viewer lease. */
export function openRoomBrowserPeer({
  onTrack,
  onDisconnected,
  iceServers = [],
  createPeer = () => new RTCPeerConnection({ iceServers }),
}: {
  onTrack: (track: MediaStreamTrack) => void;
  onDisconnected: () => void;
  iceServers?: RTCIceServer[];
  createPeer?: () => RTCPeerConnection;
}) {
  const pc = createPeer();
  let closed = false;
  const abort = new AbortController();
  const close = () => {
    if (closed) return;
    closed = true;
    abort.abort();
    pc.close();
  };
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.ontrack = ({ track }) => {
    if (!closed && track.kind === "video") {
      track.addEventListener("ended", () => {
        if (!closed) { close(); onDisconnected(); }
      }, { once: true });
      onTrack(track);
    }
  };
  pc.onconnectionstatechange = () => {
    if (!closed && ["closed", "disconnected", "failed"].includes(pc.connectionState)) {
      close();
      onDisconnected();
    }
  };
  async function offer() {
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise<void>((resolve, reject) => {
        if (pc.iceGatheringState === "complete") { resolve(); return; }
        const settle = (error?: Error) => {
          clearTimeout(timeout);
          pc.removeEventListener("icegatheringstatechange", onIce);
          pc.removeEventListener("icecandidate", onCandidate);
          abort.signal.removeEventListener("abort", onAbort);
          if (error) reject(error); else resolve();
        };
        const onIce = () => { if (pc.iceGatheringState === "complete") settle(); };
        // Once the offer contains both a UDP relay and a TLS relay, it can
        // proceed without waiting for other redundant TURN endpoints.
        // Browsers that don't expose relayProtocol keep the full wait.
        const relays = new Set<string>();
        const onCandidate = ({ candidate }: RTCPeerConnectionIceEvent) => {
          const relay = candidate as (RTCIceCandidate & { relayProtocol?: string }) | null;
          if (relay?.type !== "relay" || !relay.relayProtocol ||
              !relay.candidate || !pc.localDescription?.sdp.includes(relay.candidate)) return;
          relays.add(relay.relayProtocol);
          if (relays.has("udp") && relays.has("tls")) settle();
        };
        const onAbort = () => settle(new Error("Viewer closed."));
        const timeout = setTimeout(() => settle(), 6500);
        pc.addEventListener("icegatheringstatechange", onIce);
        if (iceServers.length) pc.addEventListener("icecandidate", onCandidate);
        abort.signal.addEventListener("abort", onAbort, { once: true });
        if (abort.signal.aborted) onAbort(); else onIce();
      });
      const sdp = pc.localDescription?.sdp;
      if (closed || !sdp || !/^a=candidate:/m.test(sdp)) throw new Error("No reachable local video candidate.");
      return sdp;
    } catch (error) {
      close();
      throw error;
    }
  }
  async function accept(answerSdp: string) {
    if (closed) throw new Error("Viewer closed.");
    try {
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    } catch (error) {
      close();
      throw error;
    }
  }
  return { offer, accept, close };
}
