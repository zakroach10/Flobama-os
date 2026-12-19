import { expect, it, vi } from "vitest";
import { createRoomVideoPeer, isRoomVideoOffer } from "../clients/mac-camera-connector/lib/room-video.mjs";
const offer = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n";

it("offers only one receive-only video track", () => {
  expect(isRoomVideoOffer(offer)).toBe(true);
  expect(isRoomVideoOffer(offer.replace("recvonly", "sendrecv"))).toBe(false);
  expect(isRoomVideoOffer(offer + "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n")).toBe(false);
  expect(isRoomVideoOffer(offer + "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n")).toBe(false);
});

it("does not start capture until connected and releases it when the viewer lease expires", async () => {
  vi.useFakeTimers();
  try {
    const track = { stop: vi.fn() };
    const onFrame = vi.fn();
    const stopFrames = vi.fn();
    const onClose = vi.fn();
    const closePeer = vi.fn();
    let peer!: Peer;
    class Peer extends EventTarget {
      connectionState = "new";
      iceGatheringState = "complete";
      localDescription = { sdp: "v=0\r\na=candidate:fixture\r\n" };
      constructor(public config: unknown) { super(); peer = this; }
      async setRemoteDescription() {}
      addTrack() {}
      async createAnswer() { return this.localDescription; }
      async setLocalDescription() {}
      close() { closePeer(); }
    }
    let sendFrame!: (frame: {width:number;height:number;data:Uint8Array})=>void;
    const openFrames = vi.fn(async (input: {onFrame: typeof sendFrame}) => {
      sendFrame = input.onFrame;
      return stopFrames;
    });
    class Source {
      createTrack() { return track; }
      onFrame(frame: unknown) { onFrame(frame); }
    }
    const result = await createRoomVideoPeer({
      rtc: { RTCPeerConnection: Peer, nonstandard: { RTCVideoSource: Source } },
      offerSdp: offer, openFrames, leaseMs: 1000, onClose,
    });
    expect(result.answerSdp).toBe("v=0\r\na=candidate:fixture\r\n");
    expect(peer.config).toEqual({ iceServers: [] });
    expect(openFrames).not.toHaveBeenCalled();
    peer.connectionState = "connected";
    peer.dispatchEvent(new Event("connectionstatechange"));
    await Promise.resolve();
    sendFrame({width:2,height:2,data:new Uint8Array(6)});
    sendFrame({width:2,height:2,data:new Uint8Array(6)});
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(result.renew(2000)).toBe(true);
    await vi.advanceTimersByTimeAsync(2001);
    expect(stopFrames).toHaveBeenCalledTimes(1);
    expect(closePeer).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith("Viewer lease expired.");
    expect(result.renew(1000)).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("reassembles NDI frames without confusing pipe chunk boundaries for frame boundaries", async () => {
  const { createRoomFrameReader, ROOM_FRAME_BYTES } = await import("../clients/mac-camera-connector/lib/room-ndi.mjs");
  const got: number[] = [];
  const push = createRoomFrameReader(({data}) => { got.push(data[0], data.at(-1)!); });
  const first = Buffer.alloc(ROOM_FRAME_BYTES, 19), second = Buffer.alloc(ROOM_FRAME_BYTES, 37);
  push(first.subarray(0, 101));
  expect(got).toEqual([]);
  push(Buffer.concat([first.subarray(101), second.subarray(0, 413)]));
  expect(got).toEqual([19, 19]);
  push(second.subarray(413));
  expect(got).toEqual([19, 19, 37, 37]);
});

it("uses a locally approved source and closes an in-flight peer when the viewer goes away", async () => {
  const { createRoomMediaWorker } = await import("../clients/mac-camera-connector/lib/room-media-worker.mjs");
  const at = Date.now(), close = vi.fn(), onStatus = vi.fn();
  let resolvePeer!: (peer: { close: typeof close; answerSdp: string; renew: ReturnType<typeof vi.fn> }) => void;
  const peerFactory = vi.fn(() => new Promise((resolve) => { resolvePeer = resolve; }));
  const worker = createRoomMediaWorker({
    rtc: {}, nativePath: "/fixture/helper", selectApprovedSource: (key: string) => key === "allowed" ? "Exact NDI Name" : null,
    onStatus, peerFactory, now: () => at,
  });
  const entry = {id:"session",mode:"webrtc",status:"requested",offerSdp:offer,expiresAt:new Date(at+10_000).toISOString()};
  worker.sync([{...entry,sourceKey:"unknown"}]);
  expect(peerFactory).not.toHaveBeenCalled();
  worker.sync([{...entry,sourceKey:"allowed"}]);
  expect(peerFactory).toHaveBeenCalledTimes(1);
  worker.sync([]);
  resolvePeer({close, answerSdp:"answer", renew:vi.fn()});
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(close).toHaveBeenCalledOnce();
  expect(onStatus).not.toHaveBeenCalled();
});

it("fetches temporary relay config before opening a relay-enabled peer, not after the viewer leaves", async () => {
  const { createRoomMediaWorker } = await import("../clients/mac-camera-connector/lib/room-media-worker.mjs");
  let finish!: (value: unknown[]) => void;
  const resolveIce = vi.fn(() => new Promise<unknown[]>(resolve => { finish = resolve; }));
  const peerFactory = vi.fn();
  const now = Date.now();
  const worker = createRoomMediaWorker({
    rtc: null,
    nativePath: "/synthetic",
    selectApprovedSource: () => "Approved test",
    onStatus: vi.fn(),
    resolveIce,
    peerFactory,
    now: () => now,
  });
  const session = { id:"room1", sourceKey:"known", offerSdp:"v=0\r\na=candidate:1 1 udp 42 192.0.2.1 50000 typ relay\r\n",
    mode:"webrtc", status:"requested", expiresAt:new Date(now+60_000).toISOString() };
  worker.sync([session]);
  worker.sync([session]);
  expect(resolveIce).toHaveBeenCalledExactlyOnceWith("room1");
  expect(peerFactory).not.toHaveBeenCalled();
  worker.sync([]);
  finish([]);
  await Promise.resolve();
  expect(peerFactory).not.toHaveBeenCalled();
});
