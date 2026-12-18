import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

it("uses selected cached media in Live Production, mutes video, and drops stale or unauthorized media",()=>{
 const dom=new JSDOM('<section id="venuePanel"><div id="venueBody"></div><div id="venueStatus"></div><button id="venueRefresh"></button></section><div id="studioStage"><div id="studioRunnerMonitor" hidden></div><img id="studioSyphonFrame"></div><span id="studioProgramLabel"></span>',{url:"http://127.0.0.1:5001/local/",runScripts:"outside-only"});
 const w=dom.window, d=w.document, monitor=d.getElementById("studioRunnerMonitor")!;
 const source=readFileSync("clients/occupancy-client/venue-ui.js","utf8");
 const id="3".repeat(24);
 try{
  w.HTMLMediaElement.prototype.pause=vi.fn();
  w.HTMLMediaElement.prototype.load=vi.fn();
  w.eval('let current;'+source.replace(/\}\)\(\);\s*$/, `
    module="wall";window.updateRunnerForTest=queue=>{
      current=queue===null?null:{desktop:{modules:["wall"]},wall:queue};
      displaySyphon();
    };
  })();`));
  const update=(w as unknown as {updateRunnerForTest:(q:unknown)=>void}).updateRunnerForTest;
  const queue={at:Date.now(),current:0,items:[{kind:"video"}],monitor:{id,offset:0,loop:true}};
  update(queue);
  const video=monitor.querySelector("video")!;
  expect(video.getAttribute("src")).toBe("wall-monitor/"+id);
  expect([video.muted,video.playsInline,video.autoplay,video.loop]).toEqual([true,true,true,true]);
  video.dispatchEvent(new w.Event("loadeddata"));
  expect(monitor.hidden).toBe(false);
  expect(d.getElementById("studioProgramLabel")?.textContent).toMatch(/Local Runner preview/);
  update(queue);expect(monitor.querySelector("video")).toBe(video);
  update({...queue,at:Date.now()-10000});expect(monitor.hidden).toBe(true);expect(video.getAttribute("src")).toBeNull();
  update({...queue,monitor:null,items:[{kind:"image",hasPreview:true,index:0,previewKey:"a".repeat(16)}]});
  const image=monitor.querySelector("img")!;
  expect(image.getAttribute("src")).toBe("wall-preview/0/"+"a".repeat(16));
  image.dispatchEvent(new w.Event("load"));
  expect(monitor.hidden).toBe(false);
  update(null);expect(monitor.hidden).toBe(true);expect(monitor.children).toHaveLength(0);
 }finally{w.close()}
});


it("makes up snapshot age and corrects a muted preview to the already-open direct wall playhead",async()=>{
 const dom=new JSDOM('<section id="venuePanel"><div id="venueBody"></div><div id="venueStatus"></div><button id="venueRefresh"></button></section><div id="studioStage"><div id="studioRunnerMonitor" hidden></div><img id="studioSyphonFrame"></div><span id="studioProgramLabel"></span>',{url:"http://127.0.0.1:5001/local/",runScripts:"outside-only"});
 const w=dom.window,d=w.document,monitor=d.getElementById("studioRunnerMonitor")!;
 const source=readFileSync("clients/occupancy-client/venue-ui.js","utf8");
 const id="3".repeat(24),key="a".repeat(32);
 let now=25_000,next:unknown={key,at:now-250,position:10.5,playing:true};
 const bridge=vi.fn(async()=>next);
 try{
  w.Date.now=()=>now;
  Object.defineProperty(w.HTMLMediaElement.prototype,"duration",{configurable:true,get:()=>30});
  w.HTMLMediaElement.prototype.play=vi.fn(async()=>{});
  w.HTMLMediaElement.prototype.pause=vi.fn();
  w.HTMLMediaElement.prototype.load=vi.fn();
  Object.assign(w,{webkit:{messageHandlers:{directWallClock:{postMessage:bridge}}}});
  w.eval('let current;'+source.replace(/\}\)\(\);\s*$/, `
    module="wall";window.updateRunnerForTest=queue=>{
      current={desktop:{modules:["wall"]},wall:queue};
      displaySyphon();
    };
  })();`));
  const update=(w as unknown as {updateRunnerForTest:(q:unknown)=>void}).updateRunnerForTest;
  const queue={at:now-3000,current:0,items:[{kind:"video"}],monitor:{id,offset:2.25,loop:true,clockKey:key}};
  update(queue);
  const video=monitor.querySelector("video")!;
  expect(video.currentTime).toBe(5.25);
  expect(video.muted).toBe(true);
  await new Promise(resolve=>setImmediate(resolve));
  expect(bridge).toHaveBeenCalledTimes(1);
  expect(video.currentTime).toBe(10.75);
  now+=1600;next={key:"b".repeat(32),at:now,position:20,playing:true};
  update({...queue,at:now,monitor:{...queue.monitor,offset:null}});
  await new Promise(resolve=>setImmediate(resolve));
  expect(bridge).toHaveBeenCalledTimes(2);
  expect(video.currentTime).toBe(10.75);
  now+=600;next={key,at:now-3000,position:29,playing:true};
  update({...queue,at:now,monitor:{...queue.monitor,offset:null}});
  await new Promise(resolve=>setImmediate(resolve));
  expect(video.currentTime).toBe(10.75);
 }finally{w.close()}
});
