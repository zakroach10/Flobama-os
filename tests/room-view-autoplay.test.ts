// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { LiveRoomPreview } from "../src/components/cameras/live-room-preview";

const m = vi.hoisted(()=>({
 track:undefined as ((track:MediaStreamTrack)=>void)|undefined,
 ice:vi.fn(async()=>({ok:true,iceServers:[]})),
 open:vi.fn(async()=>({ok:true, sessionId:"view-1"})),
 close:vi.fn(async()=>({ok:true})),
 poll:vi.fn(async()=>({ok:true,answerSdp:"answer"})),
 accept:vi.fn(async()=>{}), shutdown:vi.fn(),
}));
vi.mock("@/actions/room-view",()=>({getRoomViewerIceAction:m.ice,openLiveRoomAction:m.open,closeLiveRoomAction:m.close,pollLiveRoomAction:m.poll}));
vi.mock("@/lib/cameras/room-view-browser-peer",()=>({openRoomBrowserPeer:({onTrack}:{onTrack:(track:MediaStreamTrack)=>void})=>{m.track=onTrack;return {offer:async()=>"offer",accept:m.accept,close:m.shutdown};}}));

let element:HTMLDivElement;
let root:ReturnType<typeof createRoot>;
let visible=true;
beforeEach(()=>{
 vi.useFakeTimers();
 vi.clearAllMocks();
 visible=true;
 vi.spyOn(document,"visibilityState","get").mockImplementation(()=>visible?"visible":"hidden");
 Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);
 Reflect.set(globalThis,"React",React);
 element=document.createElement("div");
 document.body.append(element);root=createRoot(element);
});
afterEach(()=>{
 act(()=>root.unmount());
 element.remove();vi.useRealTimers();vi.restoreAllMocks();
 Reflect.deleteProperty(globalThis,"React");
 Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
});

it("starts the visible dashboard video, idles out after an hour, and does not restart automatically",async()=>{
 await act(async()=>{root.render(createElement(LiveRoomPreview,{cameraId:"camera-1",title:"Stage",autoStart:true}));});
 await act(async()=>{await vi.advanceTimersByTimeAsync(5);});
 expect(m.open).toHaveBeenCalledTimes(1);
 vi.setSystemTime(Date.now()+60*60_000);
 await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
 expect(m.close).toHaveBeenCalledWith("view-1");
 expect(element.textContent).toContain("Paused after one hour without activity.");
 expect(element.textContent).toContain("Resume Live View");
 expect(m.open).toHaveBeenCalledTimes(1);
});

it("never autoplays a dashboard opened in a hidden tab",async()=>{
 visible=false;
 await act(async()=>{root.render(createElement(LiveRoomPreview,{cameraId:"camera-1",title:"Stage",autoStart:true}));});
 await act(async()=>{await vi.advanceTimersByTimeAsync(5);});
 expect(m.open).not.toHaveBeenCalled();
});

it("shows a Play button if iPhone blocks muted autoplay without closing the live peer", async () => {
  const original = globalThis.MediaStream;
  Reflect.set(globalThis,"MediaStream",class FakeMediaStream { addTrack() {} });
  const play = vi.spyOn(HTMLMediaElement.prototype,"play")
    .mockRejectedValueOnce(new DOMException("Playback requires a gesture","NotAllowedError"))
    .mockResolvedValueOnce(undefined);
  try {
    await act(async()=>{root.render(createElement(LiveRoomPreview,{cameraId:"camera-1",title:"Stage",autoStart:true}));});
    await act(async()=>{await vi.advanceTimersByTimeAsync(5);});
    await act(async()=>{m.track?.({kind:"video"} as MediaStreamTrack);});
    const button = Array.from(element.querySelectorAll("button")).find(b=>b.textContent === "Play video");
    expect(button).toBeTruthy();
    expect(m.shutdown).not.toHaveBeenCalled();
    await act(async()=>{button?.click();});
    expect(play).toHaveBeenCalledTimes(2);
    expect(element.querySelector("video")?.muted).toBe(true);
    expect(element.querySelector("video")?.playsInline).toBe(true);
  } finally { Reflect.set(globalThis,"MediaStream",original); }
});

it("puts Start inside the player and keeps a long connection in loading state",async()=>{
 await act(async()=>root.render(createElement(LiveRoomPreview,{cameraId:"camera-1",title:"Stage"})));
 const player=element.querySelector("[data-room-video-player]")!;
 const start=player.querySelector("button")!;
 expect(start.textContent).toBe("Start live video");
 expect(m.open).not.toHaveBeenCalled();
 await act(async()=>start.click());
 expect(player.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("4");
 expect(player.textContent).toContain("Waiting for the first picture");
 expect(player.textContent).not.toContain("22 seconds");
 await act(async()=>vi.advanceTimersByTimeAsync(22_001));
 expect(player.textContent).toContain("Waiting for the first picture");
 expect(player.querySelector('[role="progressbar"]')).not.toBeNull();
 expect(element.textContent).not.toContain("Live · no audio or recording");
});
