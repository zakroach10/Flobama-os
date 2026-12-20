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

it("returns the booth answer early only after both relay transports are in it", async () => {
  vi.useFakeTimers();
  try {
    let peer!: Peer;
    class Peer extends EventTarget {
      connectionState = "new";
      iceGatheringState = "gathering";
      localDescription = { sdp: "v=0\r\n" };
      constructor() { super(); peer = this; }
      async setRemoteDescription() {}
      addTrack() {}
      async createAnswer() { return this.localDescription; }
      async setLocalDescription() {}
      close() {}
      emit(relayProtocol: string, published: boolean) {
        const candidate = `candidate:${relayProtocol} 1 udp 1 198.51.100.1 10000 typ relay`;
        if(published)this.localDescription.sdp += `a=${candidate}\r\n`;
        this.dispatchEvent(Object.assign(new Event("icecandidate"), { candidate: { type:"relay", relayProtocol, candidate } }));
      }
    }
    const openFrames = vi.fn();
    const done = vi.fn();
    const task = createRoomVideoPeer({
      rtc:{RTCPeerConnection:Peer,nonstandard:{RTCVideoSource:class{createTrack(){return {stop(){}}}}}},
      offerSdp:offer, iceServers:[{ urls:["turn:example.test", "turns:example.test"] }], openFrames, leaseMs:15000,
    }).then((result) => { done(); return result; });
    await vi.advanceTimersByTimeAsync(5);
    peer.emit("udp",true);
    peer.emit("tls",false);
    await vi.advanceTimersByTimeAsync(700);
    expect(done).not.toHaveBeenCalled();
    peer.emit("tls",true);
    const result = await task;
    expect(done).toHaveBeenCalledOnce();
    expect(result.answerSdp).toContain("candidate:tls");
    expect(openFrames).not.toHaveBeenCalled();
    result.close();
  } finally { vi.useRealTimers(); }
});

it("carries the locally discovered address hint without accepting malformed arguments", async () => {
  const { roomNdiVideoArgs } = await import("../clients/mac-camera-connector/lib/room-ndi.mjs");
  expect(roomNdiVideoArgs("Exact Name", "192.0.2.40:5961")).toEqual(["room-video", "Exact Name", "192.0.2.40:5961"]);
  for (const address of [null, "not two tokens", "x\nsecond", "x".repeat(257)])
    expect(roomNdiVideoArgs("Exact Name", address)).toEqual(["room-video", "Exact Name"]);
});

it("refuses a feed that no longer matches the approved camera at capture time", async () => {
  const { createRoomMediaWorker } = await import("../clients/mac-camera-connector/lib/room-media-worker.mjs");
  let current: string | null = "A";
  const openNdi = vi.fn();
  const peerFactory = vi.fn(async (_opts: unknown) => ({close:vi.fn(),renew:vi.fn(),answerSdp:"answer"}));
  const worker = createRoomMediaWorker({
    rtc:{},nativePath:"/fixture",selectApprovedSource:()=>current,onStatus:vi.fn(),peerFactory,openNdi,localSourceAddress:()=>"192.0.2.40:5961",
  });
  worker.sync([{id:"id",sourceKey:"key",mode:"webrtc",status:"requested",expiresAt:new Date(Date.now()+2000).toISOString(),offerSdp:offer}]);
  const {openFrames} = peerFactory.mock.calls[0]![0] as {openFrames(input:{signal:AbortSignal,onFrame:()=>void}):void};
  const input={signal:new AbortController().signal,onFrame:vi.fn()};
  openFrames(input);
  expect(openNdi).toHaveBeenCalledWith(expect.objectContaining({exactSource:"A",cachedAddress:"192.0.2.40:5961"}));
  current="B";
  expect(()=>openFrames(input)).toThrow("approved camera");
  expect(openNdi).toHaveBeenCalledOnce();
  await Promise.resolve(); worker.stop();
});
