import { expect, it, vi } from "vitest";
import { openRoomBrowserPeer } from "@/lib/cameras/room-view-browser-peer";

function fixture(candidate = true) {
  const sdp = candidate ? "v=0\r\na=candidate:fixture\r\n" : "v=0\r\n";
  const fake = Object.assign(new EventTarget(), {
    connectionState:"new",iceGatheringState:"complete",localDescription: {sdp},
    onconnectionstatechange:()=>{}, ontrack:(_: {track:MediaStreamTrack})=>{},
    addTransceiver:vi.fn(), createOffer:vi.fn(async ()=>({type:"offer", sdp})),
    setLocalDescription:vi.fn(async ()=>{}), setRemoteDescription:vi.fn(async ()=>{}), close:vi.fn(),
  });
  const onTrack = vi.fn(), onDisconnected = vi.fn();
  const peer=openRoomBrowserPeer({onTrack,onDisconnected,createPeer:()=>fake as unknown as RTCPeerConnection});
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
