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
    frameById:id=>id===1?{jpeg:"/9j/2Q=="}:null});
  try{
    const origin=new URL(ui.url).origin;
    const page=await fetch(ui.url);assert.equal(page.status,200);
    assert.match(await page.text(),/Enable Local Scans/);
    assert.equal((await fetch(origin+"/state")).status,404);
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
