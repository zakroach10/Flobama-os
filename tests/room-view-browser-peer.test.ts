import { expect, it, vi } from "vitest";
import { openRoomBrowserPeer } from "@/lib/cameras/room-view-browser-peer";

function fixture(candidate = true, withRelay = false) {
  const sdp = candidate ? "v=0\r\na=candidate:fixture\r\n" : "v=0\r\n";
  const fake = Object.assign(new EventTarget(), {
    connectionState:"new",iceGatheringState:"complete",localDescription: {sdp},
    onconnectionstatechange:()=>{}, ontrack:(_: {track:MediaStreamTrack})=>{},
    addTransceiver:vi.fn(), createOffer:vi.fn(async ()=>({type:"offer", sdp})),
    setLocalDescription:vi.fn(async ()=>{}), setRemoteDescription:vi.fn(async ()=>{}), close:vi.fn(),
  });
  const onTrack = vi.fn(), onDisconnected = vi.fn();
  const peer=openRoomBrowserPeer({onTrack,onDisconnected,iceServers: withRelay ? [{urls:"turns:relay.example:443"}] : [],createPeer:()=>fake as unknown as RTCPeerConnection});
  return {fake,peer,onTrack,onDisconnected};
}

it("opens one recvonly video track and delivers the answer through the browser peer", async () => {
  const {fake,peer,onDisconnected}=fixture();
  expect(fake.addTransceiver).toHaveBeenCalledExactlyOnceWith("video",{direction:"recvonly"});
  expect(await peer.offer()).toBe(fake.localDescription.sdp);
  await peer.accept("fixture answer");
  expect(fake.setRemoteDescription).toHaveBeenCalledExactlyOnceWith({type:"answer",sdp:"fixture answer"});
  fake.connectionState="disconnected";
  fake.onconnectionstatechange();
  expect(fake.close).toHaveBeenCalledOnce();
  expect(onDisconnected).toHaveBeenCalledOnce();
  await expect(peer.accept("late response")).rejects.toThrow("Viewer closed");
});

it("does not start a session if local candidate discovery returns nothing", async () => {
  const {fake,peer}=fixture(false);
  await expect(peer.offer()).rejects.toThrow("No reachable local video candidate");
  expect(fake.close).toHaveBeenCalledOnce();
});

function relayCandidate(fake: ReturnType<typeof fixture>["fake"], relayProtocol: string, inDescription = true) {
  const candidate = `candidate:${relayProtocol} 1 udp 1 192.0.2.1 10000 typ relay`;
  if (inDescription) fake.localDescription.sdp += `a=${candidate}\r\n`;
  fake.dispatchEvent(Object.assign(new Event("icecandidate"), {
    candidate: {candidate, type:"relay", relayProtocol},
  }));
}

it("sends a usable UDP and TLS offer before slower redundant TURN endpoints finish", async () => {
  const {fake,peer}=fixture(true,true);
  fake.iceGatheringState="gathering";
  const offered=vi.fn();
  const result=peer.offer().then(offered);
  await vi.waitFor(()=>expect(fake.setLocalDescription).toHaveBeenCalledOnce());
  relayCandidate(fake,"udp");
  relayCandidate(fake,"tls",false);
  await Promise.resolve();
  expect(offered).not.toHaveBeenCalled();
  relayCandidate(fake,"tls");
  await result;
  expect(offered).toHaveBeenCalledExactlyOnceWith(fake.localDescription.sdp);
  expect(fake.iceGatheringState).toBe("gathering");
});

it("keeps waiting for gathering when only one relay transport is available", async () => {
  const {fake,peer}=fixture(true,true);
  fake.iceGatheringState="gathering";
  const offered=vi.fn();
  const result=peer.offer().then(offered);
  await vi.waitFor(()=>expect(fake.setLocalDescription).toHaveBeenCalledOnce());
  relayCandidate(fake,"tls");
  await Promise.resolve();
  expect(offered).not.toHaveBeenCalled();
  fake.iceGatheringState="complete";
  fake.dispatchEvent(new Event("icegatheringstatechange"));
  await result;
  expect(offered).toHaveBeenCalledOnce();
});

it("cancels a pending offer when the viewer leaves", async () => {
  const {fake,peer}=fixture(true,true);
  fake.iceGatheringState="gathering";
  const result=expect(peer.offer()).rejects.toThrow("Viewer closed.");
  await vi.waitFor(()=>expect(fake.setLocalDescription).toHaveBeenCalledOnce());
  peer.close();
  await result;
  expect(fake.close).toHaveBeenCalledOnce();
});
