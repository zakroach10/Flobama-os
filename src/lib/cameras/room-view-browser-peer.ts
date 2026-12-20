import { openDirectPtz } from "./room-direct-ptz";
import { readyRelayTransports } from "./ready-relay-transports";

/** Client-only peer for explicit Room View sessions. The caller owns the viewer lease. */
export function openRoomBrowserPeer({
  onTrack,
  onAudioTrack,
  onDisconnected,
  onDirectPtzReady,
  iceServers = [],
  createPeer = () => new RTCPeerConnection({ iceServers }),
}: {
  onTrack: (track: MediaStreamTrack) => void;
  onAudioTrack?: (track: MediaStreamTrack) => void;
  onDisconnected: () => void;
  onDirectPtzReady?: (ready: boolean) => void;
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
    direct?.send("ptz_stop");
    direct?.close();
    pc.close();
  };
  pc.addTransceiver("video", { direction: "recvonly" });
  if (onAudioTrack) pc.addTransceiver("audio", { direction: "recvonly" });
  const direct = onDirectPtzReady
    ? openDirectPtz(pc.createDataChannel("flobama-room-ptz-v1",{ordered:false,maxRetransmits:0}),onDirectPtzReady)
    : undefined;
  pc.ontrack = ({ track }) => {
    if (!closed && track.kind === "video") {
      track.addEventListener("ended", () => {
        if (!closed) { close(); onDisconnected(); }
      }, { once: true });
      onTrack(track);
    } else if (!closed && track.kind === "audio") {
      onAudioTrack?.(track);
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
        let settled = false;
        let statsInFlight = false;
        let statsTimer: ReturnType<typeof setInterval> | undefined;
        const settle = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (statsTimer !== undefined) clearInterval(statsTimer);
          pc.removeEventListener("icegatheringstatechange", onIce);
          pc.removeEventListener("icecandidate", onCandidate);
          abort.signal.removeEventListener("abort", onAbort);
          if (error) reject(error); else resolve();
        };
        const onIce = () => { if (pc.iceGatheringState === "complete") settle(); };
        // Once the offer contains both a UDP relay and a TLS relay, it can
        // proceed without waiting for other redundant TURN endpoints.
        // Some browsers only report TURN transport in getStats. That
        // path keeps the same UDP + TLS evidence requirement.
        const relays = new Set<string>();
        const maybeReady = () => {
          if (relays.has("udp") && relays.has("tls")) settle();
        };
        const checkStats = async () => {
          if (settled || statsInFlight || typeof pc.getStats !== "function") return;
          if (!/^a=candidate:[^\r\n]* typ relay(?:\s|$)/m.test(pc.localDescription?.sdp ?? "")) return;
          statsInFlight = true;
          try {
            const report = await pc.getStats();
            if (settled) return;
            for (const transport of readyRelayTransports(pc.localDescription?.sdp ?? "", report.values())) {
              relays.add(transport);
            }
            maybeReady();
          } catch { /* Unsupported stats keep the existing gathering deadline. */ }
          finally { statsInFlight = false; }
        };
        const onCandidate = ({ candidate }: RTCPeerConnectionIceEvent) => {
          const relay = candidate as (RTCIceCandidate & { relayProtocol?: string }) | null;
          if (relay?.type !== "relay" || !relay.relayProtocol ||
              !relay.candidate || !pc.localDescription?.sdp.includes(relay.candidate)) return;
          relays.add(relay.relayProtocol);
          maybeReady();
        };
        const onAbort = () => settle(new Error("Viewer closed."));
        const timeout = setTimeout(() => settle(), 6500);
        pc.addEventListener("icegatheringstatechange", onIce);
        if (iceServers.length) {
          pc.addEventListener("icecandidate", onCandidate);
          if (typeof pc.getStats === "function") {
            statsTimer = setInterval(() => void checkStats(), 250);
            void checkStats();
          }
        }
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
  return { offer, accept, close, sendDirectPtz: direct?.send };
}
