// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { LiveRoomPreview } from "../src/components/cameras/live-room-preview";

const m = vi.hoisted(()=>({
 open:vi.fn(async()=>({ok:true, sessionId:"view-1"})),
 close:vi.fn(async()=>({ok:true})),
 poll:vi.fn(async()=>({ok:true,answerSdp:"answer"})),
 accept:vi.fn(async()=>{}), shutdown:vi.fn(),
}));
vi.mock("@/actions/room-view",()=>({openLiveRoomAction:m.open,closeLiveRoomAction:m.close,pollLiveRoomAction:m.poll}));
vi.mock("@/lib/cameras/room-view-browser-peer",()=>({openRoomBrowserPeer:()=>({offer:async()=>"offer",accept:m.accept,close:m.shutdown})}));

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
