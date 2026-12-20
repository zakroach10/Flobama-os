// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WallObsVisibilityToggle } from "@/components/screens/wall-obs-visibility";
import { WebWallStudio } from "@/components/screens/web-wall-studio";

const h=vi.hoisted(()=>({ad:vi.fn(), scene:vi.fn(), capture:vi.fn(), refresh:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:h.refresh})}));
vi.mock("@/actions/artist-led",()=>({activateDefaultAdRollAction:h.ad}));
vi.mock("@/actions/led-wall",()=>({activateLedWallSceneAction:h.scene}));
vi.mock("@/lib/screens/led-poster",()=>({captureLedPosterFromMediaUrl:h.capture}));
vi.mock("@/components/ui/dialog",async()=>{
  const R=await import("react");
  const C=R.createContext<{open:boolean;onOpenChange:(open:boolean)=>void} | null>(null);
  return {
    Dialog:({children,open,onOpenChange}: {children:React.ReactNode;open:boolean;onOpenChange:(open:boolean)=>void}) =>
      R.createElement(C.Provider,{value:{open,onOpenChange}},children),
    DialogTrigger:({children,render}:{children:React.ReactNode;render:React.ReactElement<{onClick?:()=>void}>}) => {
      const c=R.useContext(C);
      return R.cloneElement(render,{onClick:()=>c?.onOpenChange(true)},children);
    },
    DialogClose:({children,render}:{children:React.ReactNode;render:React.ReactElement<{onClick?:()=>void}>}) => {
      const c=R.useContext(C);
      return R.cloneElement(render,{onClick:()=>c?.onOpenChange(false)},children);
    },
    DialogContent:({children}:{children:React.ReactNode})=>R.useContext(C)?.open?R.createElement("div",{role:"dialog"},children):null,
    ...Object.fromEntries(["DialogDescription","DialogFooter","DialogHeader","DialogTitle"].map(name=>[
      name,({children}:{children:React.ReactNode})=>R.createElement("div",null,children),
    ])),
  };
});

let box:HTMLDivElement, root:ReturnType<typeof createRoot>;
const props={
  cues:[{id:"one",title:"Artist loop",bin:"artists" as const,note:"Video",visual:{
    kind:"video" as const,url:"https://example.test/loop.mp4",posterUrl:"https://example.test/loop.poster.jpg",
  }}],
  currentSceneId:null,currentPlaylistId:null,currentLabel:"Nothing selected",runnerLabel:"Idle",obsProgram:null,nextShow:"No later shows",
  scheduleHref:"/screens?wall=schedule", canTake:true,hostedPlaybackEnabled:false,adRoll:{id:"house",name:"Ad Roll"},
};
const button=(name:string)=>Array.from(box.querySelectorAll("button")).find(b=>b.textContent?.trim()===name);
beforeEach(()=>{
  vi.resetAllMocks();
  localStorage.clear();
  Reflect.set(globalThis,"React",React); Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);
  box=document.createElement("div");document.body.append(box);root=createRoot(box);
});
afterEach(()=>{
  act(()=>root.unmount()); box.remove();
  Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT"); Reflect.deleteProperty(globalThis,"React");
});

it("only starts the confirmed default playlist, not a scene, and reports it as requested",async()=>{
  h.ad.mockResolvedValue({ok:true});
  act(()=>root.render(createElement(WebWallStudio,props)));
  await act(async()=>button("Start Ad Roll")?.click());
  expect(h.ad).not.toHaveBeenCalled();
  expect(box.querySelector('[role="dialog"]')?.textContent).toContain("replaces the current cue");
  await act(async()=>button("Cancel")?.click());
  expect(h.ad).not.toHaveBeenCalled();
  await act(async()=>button("Start Ad Roll")?.click());
  await act(async()=>button("Start on wall")?.click());
  expect(h.ad).toHaveBeenCalledExactlyOnceWith("house");
  expect(h.scene).not.toHaveBeenCalled();
  expect(box.querySelector('[role="status"]')?.textContent).toContain("Check the wall to confirm playback");
  expect(h.refresh).toHaveBeenCalledOnce();
});

it("does not offer a take to unauthorized users or restart the selected playlist",()=>{
  act(()=>root.render(createElement(WebWallStudio,{...props,canTake:false})));
  expect(button("Start Ad Roll")).toBeUndefined();
  act(()=>root.render(createElement(WebWallStudio,{...props,currentPlaylistId:"house"})));
  expect(button("Ad Roll selected")?.disabled).toBe(true);
});

it("shows a stored video still and falls back to a decoded frame when it is missing",async()=>{
  h.capture.mockResolvedValue("blob:decoded");
  act(()=>root.render(createElement(WebWallStudio,props)));
  const thumbnail=box.querySelector('img[src="https://example.test/loop.poster.jpg"]')!;
  expect(thumbnail).not.toBeNull();
  expect(thumbnail.getAttribute("loading")).toBe("lazy");
  expect(h.capture).not.toHaveBeenCalled();
  await act(async()=>thumbnail.dispatchEvent(new Event("error")));
  expect(h.capture).not.toHaveBeenCalled();
  const tile=Array.from(box.querySelectorAll("button")).find(b=>b.textContent?.includes("Artist loop"))!;
  await act(async()=>{tile.click();});
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,140));});
  expect(h.capture).toHaveBeenCalledExactlyOnceWith("https://example.test/loop.mp4", expect.any(Function));
  expect(box.querySelector('img[src="blob:decoded"]')).not.toBeNull();
});

it("labels unpreviewable media and does not insert a live video into the cue grid",async()=>{
  h.capture.mockResolvedValue(null);
  act(()=>root.render(createElement(WebWallStudio,props)));
  await act(async()=>box.querySelector("img")?.dispatchEvent(new Event("error")));
  const tile=Array.from(box.querySelectorAll("button")).find(b=>b.textContent?.includes("Artist loop"))!;
  await act(async()=>{tile.click();});
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,140));});
  expect(box.textContent).toContain("Still unavailable");
  expect(box.querySelector("video")).toBeNull();
});

it("hides OBS by default and restores only the UI when the browser switch is used",async()=>{
  const cues=[...props.cues,{id:"obs",title:"Booth scene",bin:"obs" as const,note:"Video",visual:null}];
  const app=createElement(React.Fragment,null,createElement(WallObsVisibilityToggle),createElement(WebWallStudio,{...props,cues}));
  act(()=>root.render(app));
  expect(button("OBS Scenes")).toBeUndefined();
  expect(button("Start Ad Roll")).toBeDefined();
  const toggle=box.querySelector<HTMLInputElement>('[role="switch"]')!;
  await act(async()=>toggle.click());
  expect(button("OBS Scenes")).toBeDefined();
  expect(localStorage.getItem("flobama-wall-show-obs-tools")).toBe("yes");
  await act(async()=>button("OBS Scenes")?.click());
  expect(box.textContent).toContain("Booth scene");
  await act(async()=>toggle.click());
  expect(button("OBS Scenes")).toBeUndefined();
  expect(box.textContent).not.toContain("Booth scene");
  expect(h.scene).not.toHaveBeenCalled();
  expect(h.ad).not.toHaveBeenCalled();
});
