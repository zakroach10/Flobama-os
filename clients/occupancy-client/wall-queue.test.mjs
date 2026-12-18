import { test } from "node:test";
import assert from "node:assert/strict";
import { describeQueue,readWallImage,readWallQueue,openWallMonitorVideo } from "./wall-queue.mjs";
test("the runner rotation estimates current/next slots from the actual schedule",()=>{
  const queue=describeQueue({mode:"playlist",startedAt:new Date(1000).toISOString(),items:[
    {mediaKind:"image",url:"/media/graphic",durationSeconds:10},{mediaKind:"video",url:"/media/clip",durationSeconds:20}
  ]},14000);
  assert.equal(queue.current,1);assert.equal(queue.remaining,17);assert.equal(queue.items[0].previewAsset,"graphic");
  assert.equal(queue.items[1].previewAsset,null);assert.equal(queue.items[0].previewKey.length,16);
});
test("special performance modes never claim an ordinary current slot and external assets aren't exposed",()=>{
  const q=describeQueue({mode:"performance",items:[{mediaKind:"image",url:"https://outside.example/secret"}]});
  assert.equal(q.current,null);assert.equal(q.items[0].previewAsset,null);
});
test("wall previews accept only bounded local images and never follow redirects",async()=>{
  assert.equal(await readWallImage(4173,"../secret",()=>{throw Error("unexpected")}),null);
  const image=await readWallImage(4173,"graphic",async(url,options)=>{
    assert.equal(url,"http://127.0.0.1:4173/media/graphic");assert.equal(options.redirect,"error");
    return new Response(Buffer.from([1,2]),{headers:{"content-type":"image/png"}});
  });
  assert.equal(image.type,"image/png");assert.equal(image.bytes.length,2);
  assert.equal(await readWallImage(4173,"graphic",async()=>new Response("secret",{headers:{"content-type":"text/html"}})),null);
  assert.equal(await readWallQueue(4173,async()=>new Response("",{status:503})),null);
});

test("queue distinguishes local files from live streams and scenes",()=>{
 const q=describeQueue({mode:"playlist",items:[{kind:"media",mediaKind:"video",url:"/media/clip"},{kind:"media",mediaKind:"youtube",url:"https://example.test/video"},{kind:"obs"},{kind:"media",url:null}]});
 assert.deepEqual(q.items.map(i=>i.delivery),["local","stream","scene","pending"]);
});

test("Runner monitor uses only the currently scheduled cached media and keys each run",()=>{
  const manifest={mode:"playlist",revision:"a",startedAt:new Date(1000).toISOString(),items:[
    {mediaKind:"video",url:"/media/opener",durationSeconds:10},
    {mediaKind:"youtube",url:"https://example.test/free",durationSeconds:5}
  ]};
  const a=describeQueue(manifest,3000);
  assert.equal(a.monitor.asset,"opener");
  assert.equal(a.monitor.offset,2);
  assert.equal(describeQueue(manifest,3250).monitor.offset,2.25);
  assert.match(a.monitor.clockKey,/^[a-f0-9]{32}$/);
  assert.equal(a.monitor.loop,false);
  assert.equal(describeQueue(manifest,12000).monitor,null);
  assert.notEqual(describeQueue({...manifest,revision:"b"},3000).monitor.id,a.monitor.id);
  const scene=describeQueue({mode:"scene",items:[manifest.items[0]]}).monitor;
  assert.equal(scene.loop,true);
  assert.equal(scene.offset,null,"single scene has no known playhead unless the direct window reports it");
  assert.equal(scene.clockKey,a.monitor.clockKey);
  const one=describeQueue({...manifest,items:[manifest.items[0]]},16250).monitor;
  assert.equal(one.loop,true);
  assert.equal(one.offset,15.25,"one-item rotations loop by video duration, without restarting each slot");

  assert.equal(describeQueue({mode:"scene",items:[{mediaKind:"video",url:"/recordings/0123456789abcdef/media"}]}).monitor,null);
});

test("Runner video proxy does not follow redirects, arbitrary paths, or non-video payloads",async()=>{
  const range="bytes=5-9",c=new AbortController();
  const clip=await openWallMonitorVideo(4173,"opener",range,c.signal,async(url,opts)=>{
    assert.equal(url,"http://127.0.0.1:4173/media/opener");
    assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");assert.equal(opts.headers.range,range);
    return new Response("12345",{status:206,headers:{"Content-Type":"video/mp4","Content-Range":"bytes 5-9/20","Content-Length":"5"}});
  });
  assert.equal(clip.status,206);assert.equal(clip.headers["content-range"],"bytes 5-9/20");
  assert.equal(await new Response(clip.body).text(),"12345");
  let called=false;
  for(const [asset,requestRange] of [["..",range],["a/b",range],["ok","bytes=0-2,5-9"]]){
    assert.equal(await openWallMonitorVideo(4173,asset,requestRange,c.signal,async()=>{called=true}),null);
  }
  assert.equal(called,false);
  assert.equal(await openWallMonitorVideo(4173,"opener",range,c.signal,async()=>new Response("<html>",{headers:{"Content-Type":"text/html"}})),null);
  assert.equal(await openWallMonitorVideo(4173,"opener",range,c.signal,async()=>Response.redirect("https://example.test/")),null);
});
