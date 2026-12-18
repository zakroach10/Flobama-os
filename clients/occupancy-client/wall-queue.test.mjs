import { test } from "node:test";
import assert from "node:assert/strict";
import { describeQueue,readWallImage,readWallQueue } from "./wall-queue.mjs";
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
