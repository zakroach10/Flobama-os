import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
const script=readFileSync("clients/occupancy-client/venue-ui.js","utf8");
const flush=()=>new Promise(r=>setTimeout(r,20));
function setup(modules:string[],api=vi.fn()){
 const dom=new JSDOM('<section id="venuePanel" hidden><h2 id="venueTitle"></h2><button id="venueRefresh"></button><div id="venueStatus"></div><div id="venueBody"></div></section><input id="runnerPairCode">',{runScripts:"outside-only",url:"http://127.0.0.1:4173/local/"});
 const win=dom.window as unknown as Window & {current:unknown;webkit:unknown;venueUI:{open:(key:string)=>void;close:()=>void};showPage:()=>void;showNativeModule:()=>void;eval:(code:string)=>unknown;confirm:()=>boolean};
 win.current={desktop:{modules}};win.webkit={messageHandlers:{venueApi:{postMessage:api}}};
 win.showPage=vi.fn();win.showNativeModule=vi.fn();win.confirm=()=>true;
 win.eval(script);return {dom,win,api};
}
it("renders actual wall visuals and sends take through the native API, without a page navigation",async()=>{
 const api=vi.fn(async({operation})=>operation==="read"?{
   ok:true,wall:{currentlyPlaying:"House Ads",connected:true},playback:{mode:"playlist",playlist:[]},scenes:[{id:"band",title:"Band graphic",kind:"media",media_kind:"image",preview_url:"https://assets.example.test/band.png"}],playlists:[{id:"house",name:"House Ads"}],defaultPlaylistId:"house",canConfigure:false,canTake:true,
 }:operation==="schedule"?{ok:true,listings:[]}:{ok:true,message:"Saved"});
 const {dom,win}=setup(["wall"],api);try{
  win.venueUI.open("wall");await flush();
  expect(dom.window.document.body.textContent).toContain("House Ads");
  [...dom.window.document.querySelectorAll("button")].find(b=>b.textContent==="Media Library")!.click();
  [...dom.window.document.querySelectorAll("button")].find(b=>b.textContent?.startsWith("Uploads"))!.click();
  const visual=dom.window.document.querySelector<HTMLButtonElement>(".visual-card")!;expect(visual.textContent).toContain("Band graphic");visual.click();
  const take=[...dom.window.document.querySelectorAll("button")].find(b=>b.textContent==="Take to wall")!;take.click();await flush();
  expect(api).toHaveBeenCalledWith({module:"wall",operation:"scene",input:{sceneId:"band"}});
  expect(dom.window.location.href).toBe("http://127.0.0.1:4173/local/");
 }finally{dom.window.close()}
});
it("does not fetch unavailable tools and exposes a timer control when authorized",async()=>{
 const api=vi.fn(async(_request:{operation:string})=>({ok:true,timer:{active:false},serverNow:new Date().toISOString()}));
 const {dom,win}=setup(["timer"],api);try{
   win.venueUI.open("wall");expect(api).not.toHaveBeenCalled();
   win.venueUI.open("timer");await flush();
   expect(api).toHaveBeenCalledWith({module:"timer",operation:"read",input:{}});
   const start=[...dom.window.document.querySelectorAll("button")].find(b=>b.textContent==="Start on wall")!;
   expect(start).toBeTruthy();start.click();await flush();
   expect(api.mock.calls.some(([v])=>v.operation==="start")).toBeTruthy();
 }finally{dom.window.close()}
});

it("separates all three media bins, and previews without sending a wall command",async()=>{
 const scenes=[
  {id:"band",title:"Artist loop",artist_id:"band-id",kind:"media",media_kind:"video",preview_url:"https://assets.example.test/loop.poster.jpg"},
  {id:"upload",title:"Uploaded poster",artist_id:null,kind:"media",media_kind:"image",preview_url:"https://assets.example.test/upload.png"},
  {id:"obs",title:"OBS static",kind:"obs",obs_scene_name:"Static display"},
 ];
 const api=vi.fn(async({operation})=>operation==="schedule"?{ok:true,listings:[]}:
  {ok:true,canTake:true,scenes,wall:{currentlyPlaying:"House"},playlists:[]});
 const {dom,win}=setup(["wall"],api);
 try{
  win.venueUI.open("wall");await flush();
  const click=(name:string)=>[...dom.window.document.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent?.startsWith(name))!.click();
  click("Media Library");
  expect(dom.window.document.querySelector(".studio-library-grid")?.textContent).toContain("Artist loop");
  expect(dom.window.document.querySelector(".studio-library-grid")?.textContent).not.toContain("Uploaded poster");
  click("Uploads");
  expect(dom.window.document.querySelector(".studio-library-grid")?.textContent).toContain("Uploaded poster");
  click("OBS Scenes");
  expect(dom.window.document.querySelector(".studio-library-grid")?.textContent).toContain("OBS static");
  dom.window.document.querySelector<HTMLButtonElement>(".studio-library-grid button")!.click();
  expect(dom.window.document.querySelector(".studio-library-preview")?.textContent).toContain("no stored still");
  expect(api.mock.calls.some(([call])=>call.operation==="scene")).toBe(false);
 }finally{dom.window.close()}
});

it("keeps the three cue bins below the player while preserving the fixed dashboard and main picture",async()=>{
 const scene={id:"v1",title:"Preview artwork",kind:"media",artist_id:"a",media_kind:"video",asset_url:"https://assets.example.test/loop.mp4"};
 const api=vi.fn(async({operation})=>operation==="schedule"?{ok:true,listings:[]}:{ok:true,canTake:true,
  wall:{currentlyPlaying:"Current rotation"},scenes:[scene],playlists:[]});
 const {dom,win}=setup(["wall","timer"],api);
 try{
  win.venueUI.open("wall");await flush();
  const doc=dom.window.document;
  const stage=doc.querySelector("#studioStage")!;
  const controls=doc.querySelector("#studioInlinePicker")!;
  expect(doc.body.classList.contains("wall-dashboard")).toBe(true);
  expect(stage.compareDocumentPosition(controls)&4).toBeTruthy();
  const before=stage.innerHTML;
  controls.querySelector<HTMLButtonElement>(".visual-card")!.click();
  expect(stage.innerHTML).toBe(before);
  expect(controls.querySelector("video")?.muted).toBe(true);
  expect(controls.querySelector("video")?.src).toBe(scene.asset_url);
  expect(api.mock.calls.some(([call])=>call.operation==="scene")).toBe(false);
  win.venueUI.open("timer");await flush();
  expect(doc.body.classList.contains("wall-dashboard")).toBe(false);
 }finally{dom.window.close()}
});

it("keeps Syphon opt-in, local, and separate from all venue commands",async()=>{
 const api=vi.fn(async({operation})=>operation==="schedule"?{ok:true,listings:[]}:{ok:true,canTake:true,scenes:[],wall:{connected:true}});
 const monitor=vi.fn(async ({operation})=>{
  if(operation==="publishers")return {state:"available",publishers:[{id:"fixture-id",name:"Program",app:"Syphon test"}]};
  if(operation==="select")return {state:"waiting"};
  if(operation==="frame")return {state:"frame",label:"Syphon test / Program",jpeg:"/9j/2Q=="};
  return {state:"stopped"};
 });
 const {dom,win}=setup(["wall","timer"],api);
 (win.webkit as {messageHandlers:Record<string,unknown>}).messageHandlers.syphonPreview={postMessage:monitor};
 try{
  win.venueUI.open("wall");await flush();
  const doc=dom.window.document;
  expect(monitor).not.toHaveBeenCalled();
  [...doc.querySelectorAll("button")].find(b=>b.textContent==="Find Syphon feed")!.click();await flush();
  const chooser=doc.querySelector<HTMLSelectElement>('[aria-label="Syphon publisher"]')!;
  chooser.value="fixture-id";chooser.dispatchEvent(new dom.window.Event("change"));
  [...doc.querySelectorAll("button")].find(b=>b.textContent==="Monitor")!.click();await flush();
  expect(monitor).toHaveBeenCalledWith({operation:"select",id:"fixture-id"});
  expect(doc.querySelector<HTMLImageElement>("#studioSyphonFrame")?.hidden).toBe(false);
  expect(doc.querySelector("#studioProgramLabel")?.textContent).toContain("Syphon test / Program");
  expect(api.mock.calls.every(([call])=>["read","schedule"].includes(call.operation))).toBe(true);
  win.venueUI.open("timer");await flush();
  expect(monitor).toHaveBeenCalledWith({operation:"stop"});
  expect(doc.querySelector("#studioSyphonFrame")).toBeNull();
 }finally{dom.window.close()}
});
