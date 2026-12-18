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
