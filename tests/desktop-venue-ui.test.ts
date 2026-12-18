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
   ok:true,wall:{currentlyPlaying:"House Ads",connected:true},playback:{mode:"playlist",playlist:[]},scenes:[{id:"band",title:"Band graphic",kind:"media",media_kind:"image",preview_url:"https://assets.example.test/band.png"}],playlists:[{id:"house",name:"House Ads"}],defaultPlaylistId:"house",canConfigure:false,
 }:{ok:true,message:"Saved"});
 const {dom,win}=setup(["wall"],api);try{
  win.venueUI.open("wall");await flush();
  expect(dom.window.document.body.textContent).toContain("House Ads");
  const visual=dom.window.document.querySelector<HTMLButtonElement>(".visual-card")!;expect(visual.textContent).toContain("Band graphic");visual.click();
  const take=[...dom.window.document.querySelectorAll("button")].find(b=>b.textContent==="TAKE TO WALL")!;take.click();await flush();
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

it("offers Server Station only the tools authorized for this operator", async () => {
 const api=vi.fn(async()=>({ok:true,wall:{connected:false},playback:{mode:"idle"}}));
 const {dom,win}=setup(["server","stationWall"],api);
 try {
  win.venueUI.open("server");await flush();
  expect(dom.window.document.querySelector(".quick-grid")?.textContent).toBe("Approved wall visuals");
  win.venueUI.open("upload");win.venueUI.open("timer");
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith({module:"server",operation:"read",input:{}});
 } finally {dom.window.close()}
});

it("loads and edits a playlist queue without activating it", async () => {
 const api=vi.fn(async({operation})=>operation==="read"?{
   ok:true,wall:null,scenes:[{id:"test-scene",title:"Test visual",kind:"media"}],
   playlists:[{id:"qa",name:"QA only"}],canConfigure:true,
 }:operation==="playlistItems"?{ok:true,items:[]}:{ok:true});
 const {dom,win}=setup(["wall"],api);
 try {
  win.venueUI.open("wall");await flush();
  const doc=dom.window.document;
  const click=(label:string)=>[...doc.querySelectorAll("button")].find(b=>b.textContent===label)!.click();
  click("Edit queue");await flush();
  doc.querySelector<HTMLSelectElement>("#playlistEditor select")!.value="test-scene";
  doc.querySelector<HTMLInputElement>("#playlistEditor input[type=number]")!.value="25";
  click("Add visual");await flush();
  expect(api.mock.calls.map(([request])=>request.operation)).toEqual(["read","playlistItems","addItem","playlistItems"]);
  expect(api).toHaveBeenCalledWith({module:"wall",operation:"addItem",input:{playlistId:"qa",sceneId:"test-scene",durationSeconds:25}});
 } finally {dom.window.close()}
});
