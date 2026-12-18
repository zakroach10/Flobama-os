import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startLocalUi } from "./local-ui.mjs";

test("local app isolates control and frame routes from external websites",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"flobama-ui-"));
  let seen=0,actions=0;
  const ui=await startLocalUi({configDir:dir,state:()=>({frames:[{id:1,count:1}]}),
    onSeen:()=>seen++,onControl:async()=>{actions++;return {ok:true,message:"disabled"}},
    frameById:id=>id===1?{jpeg:"/9j/2Q=="}:null,liveFrame:after=>after===7?{active:true,unchanged:true}:{active:true,frame:{id:7,count:1,preview:{jpeg:"/9j/2Q==",detections:[{x:.2,y:.4,counted:true}]}}}});
  try{
    const origin=new URL(ui.url).origin;
    const page=await fetch(ui.url);assert.equal(page.status,200);
    assert.match(await page.text(),/Enable Local Scans/);
    assert.equal((await fetch(origin+"/state")).status,404);
    assert.equal((await fetch(origin+"/live")).status,404);
    const live=await fetch(ui.url+"live");assert.equal(live.headers.get("cache-control"),"no-store");assert.equal((await live.json()).frame.count,1);
    assert.equal((await (await fetch(ui.url+"live?after=7")).json()).unchanged,true);
    const state=await fetch(ui.url+"state");assert.deepEqual(await state.json(),{frames:[{id:1,count:1}]});
    assert.equal(seen,1);
    const frame=await fetch(ui.url+"frame/1");assert.equal(frame.headers.get("content-type"),"image/jpeg");
    assert.equal(frame.headers.get("cache-control"),"no-store");
    assert.equal((await fetch(ui.url+"control",{method:"POST",headers:{"content-type":"application/json",origin:"https://evil.example"},body:'{"action":"disarm"}'})).status,403);
    assert.equal(actions,0);
    assert.equal((await fetch(ui.url+"control",{method:"POST",headers:{"content-type":"application/json",origin},body:'{"action":"disarm"}'})).status,200);
    assert.equal(actions,1);
    assert.equal(JSON.parse(await readFile(join(dir,"ui.json"),"utf8")).url,ui.url);
  }finally{await ui.close();await rm(dir,{recursive:true,force:true});}
});

test("only authorized local dashboard requests can read Runner video; range and GET-only semantics are preserved",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"flobama-monitor-"));
  const id="4".repeat(24);let allowed=false,requests=0;
  const ui=await startLocalUi({configDir:dir,state:()=>({}),onSeen(){},frameById:()=>null,
    canViewWall:()=>allowed,
    wallVideo:async (key,range)=>{
      requests++;assert.equal(key,id);assert.equal(range,"bytes=0-1");
      return {status:206,headers:{"Content-Type":"video/mp4","Content-Range":"bytes 0-1/8"},body:new Response("ab").body};
    }
  });
  try{
    const target=ui.url+"wall-monitor/"+id,headers={Range:"bytes=0-1"};
    assert.equal((await fetch(target,{headers})).status,403);
    assert.equal(requests,0);allowed=true;
    assert.equal((await fetch(new URL(ui.url).origin+"/wall-monitor/"+id,{headers})).status,404);
    assert.equal((await fetch(target,{method:"POST",headers})).status,404);
    assert.equal((await fetch(target+"?url=/control",{headers})).status,404);
    assert.equal(requests,0);
    const r=await fetch(target,{headers});
    assert.equal(r.status,206);assert.equal(r.headers.get("content-range"),"bytes 0-1/8");
    assert.equal(await r.text(),"ab");assert.equal(requests,1);
  }finally{await ui.close();await rm(dir,{recursive:true,force:true});}
});
