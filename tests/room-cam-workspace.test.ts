import React,{createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {CamerasWorkspace} from "@/components/cameras/cameras-workspace";
import type {StaffCameraDevice,StaffCameraSource} from "@/lib/cameras/types";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock("@/actions/cameras",()=>({}));
vi.mock("@/components/cameras/live-room-preview",()=>({
  LiveRoomPreview:({autoStart,compact,title}: {autoStart:boolean;compact:boolean;title:string})=>createElement("div",{"data-autoplay":autoStart,"data-compact":compact},title),
}));
vi.mock("@/components/cameras/camera-ptz-pad",()=>({
  CameraPtzPad:({joystick,disabled}: {joystick:boolean;disabled:boolean})=>createElement("div",{"data-joystick":joystick,"data-blocked":disabled}),
}));
vi.mock("@/components/cameras/camera-view-labels",()=>({CameraViewLabels:()=>createElement("div",null,"Preset setup")}));
vi.mock("@/components/cameras/camera-inventory-form",()=>({CameraInventoryForm:()=>createElement("div",null,"Inventory setup")}));
vi.mock("@/components/cameras/mac-camera-download",()=>({MacCameraDownload:()=>null}));

const camera={id:"room-one",title:"Room Cam 1",protocol:"ndi_ptz",deviceId:"booth",isProgramOutput:false,isSimulated:false,online:true,
  supportsPtz:true,supportsZoom:true,linkStatus:"ndi_live",capabilities:{roomView:true,speeds:[8]}} as StaffCameraSource;
const device={id:"booth",label:"Booth",online:true,revokedAt:null,remoteControlEnabled:true,lastSeenAt:new Date().toISOString(),statusDetail:"Room View ready · test"} as StaffCameraDevice;
const base={devices:[device],cameras:[camera],inventory:[],leases:[],currentUserId:"owner",canConfigure:true,canOperate:true,allowLiveRoom:true,apiBase:"https://example.invalid"};

beforeEach(()=>Reflect.set(globalThis,"React",React));
afterEach(()=>Reflect.deleteProperty(globalThis,"React"));
it("puts the automatically loading Room Cam and gated joystick first, with no source sidebar or setup controls",()=>{
  const html=renderToStaticMarkup(createElement(CamerasWorkspace,{...base,singleRoom:true,showSetup:false,settingsHref:"/settings?section=cameras"}));
  expect(html).toContain("<h1");
  expect(html).toContain("Room Cam");
  expect(html).toContain('data-autoplay="true"');
  expect(html).toContain('data-joystick="true"');
  expect(html).toContain('data-blocked="true"');
  expect(html).toContain("/settings?section=cameras");
  expect(html).not.toMatch(/Available cameras|Camera setup|Preset setup/);
});
it("keeps naming and inventory in Settings without mounting any live video or joystick",()=>{
  const html=renderToStaticMarkup(createElement(CamerasWorkspace,{...base,setupOnly:true,allowLiveRoom:false}));
  expect(html).toContain("Preset setup");
  expect(html).toContain("Inventory setup");
  expect(html).not.toMatch(/data-autoplay|data-joystick|Available cameras/);
});
