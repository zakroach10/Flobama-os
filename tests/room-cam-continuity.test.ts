// @vitest-environment jsdom
import React,{act,createElement as h} from "react";
import {createRoot} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {RoomPreviewContinuity,SharedRoomPreview} from "@/components/cameras/shared-room-preview";

const m=vi.hoisted(()=>({path:"/dashboard",mount:vi.fn(),close:vi.fn(),send:vi.fn()}));
vi.mock("next/navigation",()=>({usePathname:()=>m.path}));
vi.mock("@/components/cameras/live-room-preview",async()=>{
  const R=await import("react");
  return {LiveRoomPreview(props:{cameraId:string;compact?:boolean;onLiveChange?:(live:boolean,id?:string)=>void;onDirectPtz?:(send:unknown,ready:boolean)=>void}) {
    R.useEffect(()=>{
      m.mount(props.cameraId);
      props.onLiveChange?.(true,"viewer-"+props.cameraId);
      props.onDirectPtz?.(m.send,true);
      return ()=>m.close(props.cameraId);
    },[props.cameraId,props.onDirectPtz,props.onLiveChange]);
    return R.createElement("video",{"data-camera":props.cameraId,"data-compact":String(Boolean(props.compact))});
  }};
});
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(()=>{
  m.path="/dashboard";vi.clearAllMocks();
  Reflect.set(globalThis,"React",React);
  Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);
  host=document.createElement("div");document.body.appendChild(host);
  root=createRoot(host);
});
afterEach(()=>{
  act(()=>root.unmount());host.remove();vi.useRealTimers();
  Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
  Reflect.deleteProperty(globalThis,"React");
});
function page(path:string,camera:string|null,onLiveChange?: (live:boolean,id?:string)=>void,onDirectPtz?: (send:unknown,ready:boolean)=>void) {
  m.path=path;
  act(()=>root.render(h(RoomPreviewContinuity,null,h("main",{key:path},
    camera ? h(SharedRoomPreview,{cameraId:camera,title:"Room Cam",autoStart:true,compact:path==="/cameras",onLiveChange,onDirectPtz}) : "Other controls",
  ))));
}
it("moves exactly the same video node and reuses live ID and PTZ on Dashboard → Room Cam → Dashboard",()=>{
  page("/dashboard","same");
  const video=host.querySelector("video");
  expect(video).not.toBeNull();
  const live=vi.fn(),controls=vi.fn();
  page("/cameras","same",live,controls);
  expect(host.querySelector("video")).toBe(video);
  expect(video?.dataset.compact).toBe("true");
  expect(m.mount).toHaveBeenCalledExactlyOnceWith("same");
  expect(m.close).not.toHaveBeenCalled();
  expect(live).toHaveBeenLastCalledWith(true,"viewer-same");
  expect(controls).toHaveBeenLastCalledWith(m.send,true);
  page("/dashboard","same");
  expect(host.querySelector("video")).toBe(video);
  expect(m.close).not.toHaveBeenCalled();
  page("/programming",null);
  expect(host.querySelector("video")).toBeNull();
  expect(m.close).toHaveBeenCalledExactlyOnceWith("same");
});
it("ends the previous viewer on a camera change or closing the dashboard preview",()=>{
  page("/dashboard","one");
  const first=host.querySelector("video");
  page("/cameras","two");
  expect(host.querySelector("video")).not.toBe(first);
  expect(m.close).toHaveBeenCalledWith("one");
  page("/dashboard","two");
  page("/dashboard",null);
  expect(m.close).toHaveBeenCalledWith("two");
  page("/cameras",null);
  expect(m.mount.mock.calls).toEqual([["one"],["two"]]);
});
it("closes a handoff when the destination has no matching room viewer",async()=>{
  vi.useFakeTimers();
  page("/dashboard","room");
  page("/cameras",null);
  expect(m.close).not.toHaveBeenCalled();
  expect(host.querySelector("video")).toBeNull();
  await act(async()=>vi.advanceTimersByTimeAsync(1501));
  expect(m.close).toHaveBeenCalledExactlyOnceWith("room");
});
