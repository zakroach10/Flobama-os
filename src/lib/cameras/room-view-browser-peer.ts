/** Client-only peer for explicit Room View sessions. The caller owns the viewer lease. */
export function openRoomBrowserPeer({
  onTrack,
  onDisconnected,
  createPeer = () => new RTCPeerConnection({ iceServers: [] }),
}: {
  onTrack: (track: MediaStreamTrack) => void;
  onDisconnected: () => void;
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
          abort.signal.removeEventListener("abort", onAbort);
          if (error) reject(error); else resolve();
        };
        const onIce = () => { if (pc.iceGatheringState === "complete") settle(); };
        const onAbort = () => settle(new Error("Viewer closed."));
        const timeout = setTimeout(() => settle(new Error("Local network negotiation timed out.")), 6500);
        pc.addEventListener("icegatheringstatechange", onIce);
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
