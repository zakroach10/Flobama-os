import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

const script = readFileSync("clients/local-runner/wall-player/player.js", "utf8");
const start = "2026-12-19T12:00:00.000Z";
const time = Date.parse(start);

function player(initial: object) {
  const dom = new JSDOM('<div id="stage"></div>', { runScripts:"outside-only", url:"http://127.0.0.1:9000/wall" });
  const w = dom.window;
  let playback = initial;
  const tickers: (() => void)[] = [];
  const load = vi.fn();
  const play = vi.fn(async () => {});
  const request = vi.fn(async () => ({ ok:true, json:async () => playback }));
  Object.assign(w,{ fetch:request, AbortSignal, setInterval:(cb:()=>void)=>tickers.push(cb) });
  Object.assign(w.HTMLMediaElement.prototype,{load,play});
  w.Date.now = () => time;
  w.eval(script + "\nObject.assign(globalThis,{checkRefresh:refresh,checkVideo:checkAdVideo});");
  const api = w as unknown as { checkRefresh:()=>Promise<void>;checkVideo:(now:number)=>void };
  return {dom,w,api,request,tickers,load,play,setPlayback:(data:object)=>{playback=data}};
}

it("draws the next cached frame even if polling crosses a playlist boundary before the rotation tick", async () => {
  const items = [
    { id:"one", url:"/media/one", mediaKind:"image", durationSeconds:10 },
    { id:"two", url:"/media/two", mediaKind:"image", durationSeconds:10 },
  ];
  const p=player({mode:"playlist",revision:"same",startedAt:start,items});
  try {
    await vi.waitFor(()=>expect(p.w.document.querySelector("img")?.getAttribute("src")).toBe("/media/one"));
    p.w.Date.now=()=>time+10_001;
    await p.api.checkRefresh();
    expect(p.w.document.querySelector("img")?.getAttribute("src")).toBe("/media/two");
    const frame=p.w.document.querySelector("img");
    await p.api.checkRefresh();
    expect(p.w.document.querySelector("img")).toBe(frame);
    expect(p.request.mock.calls.length).toBe(3);
  } finally { p.w.close(); }
});

it("retries one stalled local ad video without replacing the wall DOM, and stops hammering a failed element", async () => {
  const p=player({mode:"scene",items:[{id:"ad",url:"/media/ad",mediaKind:"video"}]});
  try {
    await vi.waitFor(()=>expect(p.w.document.querySelector("video")).not.toBeNull());
    const video=p.w.document.querySelector("video")!;
    p.api.checkVideo(1_000_000);
    p.api.checkVideo(2_000_000);
    expect(p.load).toHaveBeenCalledTimes(1);
    expect(p.w.document.querySelector("video")).toBe(video);
    video.currentTime=1;
    p.api.checkVideo(2_000_001);
    p.api.checkVideo(2_011_000);
    expect(p.load).toHaveBeenCalledTimes(2);
  } finally { p.w.close(); }
});

it("never restarts a stalled performance from the ad watchdog", async () => {
  const p=player({mode:"performance",items:[{id:"live",url:"/media/live",mediaKind:"video"}]});
  try {
    await vi.waitFor(()=>expect(p.w.document.querySelector("video")).not.toBeNull());
    p.api.checkVideo(1_000_000);
    p.tickers[0]();
    expect(p.load).not.toHaveBeenCalled();
  } finally { p.w.close(); }
});
