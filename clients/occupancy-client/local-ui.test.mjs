import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startLocalUi } from "./local-ui.mjs";

test("stage routes are local, private, and have no old scan endpoints",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"flobama-ui-"));
  let allowed=false,actions=0;
  const ui=await startLocalUi({
    configDir:dir,state:()=>({stageAllowed:allowed}),
    onControl:async()=>{actions++;return {ok:true}},
    stageState:()=>allowed?[{frameId:1}]:null,
    stageFrame:id=>allowed&&id===1?{jpeg:"/9j/2Q=="}:null
  });
  try{
    const origin=new URL(ui.url).origin;
    assert.match(await (await fetch(ui.url)).text(),/Stage Director/);
    assert.equal((await fetch(origin+"/stage-state")).status,404);
    assert.equal((await fetch(ui.url+"live")).status,404);
    assert.equal((await fetch(ui.url+"frame/1")).status,404);
    assert.equal((await fetch(ui.url+"stage-state")).status,403);
    allowed=true;
    const state=await fetch(ui.url+"stage-state");
    assert.equal(state.headers.get("cache-control"),"no-store");
    assert.deepEqual(await state.json(),{feeds:[{frameId:1}]});
    const frame=await fetch(ui.url+"stage-frame/1");
    assert.equal(frame.headers.get("content-type"),"image/jpeg");
    assert.equal(frame.headers.get("cache-control"),"no-store");
    const post=(origin)=>fetch(ui.url+"control",{method:"POST",headers:{"content-type":"application/json",origin},body:'{"action":"stageStop"}'});
    assert.equal((await post("https://evil.example")).status,403);
    assert.equal(actions,0);
    assert.equal((await post(origin)).status,200);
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
