import test from "node:test";
import assert from "node:assert/strict";
import {performScan} from "./lib.mjs";
const plan={id:"run",revision:"v1",source:"NDI (Camera)",returnPreset:9,zones:[{label:"Floor",preset:1,left:0,right:0.7},{label:"Bar",preset:2,left:0.3,right:1}]};
function fixture({denyAt=Infinity, failNative=false, localReady=true}={}) {
  let checks=0;const moves=[],finishes=[];
  return {moves,finishes,env:{
    interlock:async()=>({localReady}),
    api:async p=>{if(p.operation==="guard")return {allowed:++checks<denyAt,reason:"Ecamm active"};finishes.push(p);return {saved:true};},
    native:async args=>{moves.push(args);if(failNative&&args[0]==="count")throw Error("No video");return args[0]==="count"?{count:5}:{ok:true};},
    wait:async()=>{},guardIntervalMs:1,
  }};
}
test("two genuine wide shots and safe return publish once",async()=>{
  const f=fixture();const result=await performScan(plan,f.env);
  assert.equal(result.ok,true);assert.deepEqual(f.moves.map(a=>a[0]),["recall","count","recall","count","recall"]);
  assert.deepEqual(f.finishes[0].counts,[{label:"Floor",count:5},{label:"Bar",count:5}]);
});
test("blocked or disarmed never moves",async()=>{
  for(const args of [{denyAt:1},{localReady:false}]){
    const f=fixture(args);assert.equal((await performScan(plan,f.env)).ok,false);assert.equal(f.moves.length,0);assert.ok(!f.finishes[0].counts);
  }
});
test("takeover after first movement: no return or partial count",async()=>{
  const f=fixture({denyAt:2});assert.equal((await performScan(plan,f.env)).ok,false);assert.equal(f.moves.length,1);assert.ok(!f.finishes[0].counts);
});
test("camera frame error never publishes a fabricated count",async()=>{
  const f=fixture({failNative:true});assert.equal((await performScan(plan,f.env)).ok,false);assert.equal(f.moves.length,2);assert.ok(!f.finishes[0].counts);
});
test("local Ecamm status must be explicitly idle and fresh",async()=>{
  const {localEcammIdle}=await import("./lib.mjs");
  const now=Date.now();
  const state={connected:true,uuid:"local-uuid",lastSuccessAt:new Date(now).toISOString(),broadcast:{active:false,kind:"idle"},info:{buttonLabel:"Start Recording"}};
  assert.equal(localEcammIdle(state,now),true);
  assert.equal(localEcammIdle({...state,info:{buttonLabel:"Stop Recording"}},now),false);
  assert.equal(localEcammIdle({...state,broadcast:{active:true,kind:"broadcast"}},now),false);
  assert.equal(localEcammIdle({...state,lastSuccessAt:new Date(now-5000).toISOString()},now),false);
});
test("client does not report success if server rejects the result",async()=>{
  const f=fixture();
  const api=f.env.api;
  f.env.api=async p=>p.operation==="finish"?{saved:false}:api(p);
  const result=await performScan(plan,f.env);
  assert.equal(result.ok,false);
});
test("actual preview dots are local-only and agree with the count",async()=>{
  const f=fixture();const events=[];
  const preview={jpeg:"/9j/2Q==",width:1000,height:560,detections:[{x:.2,y:.4,counted:true},{x:.8,y:.5,counted:false}]};
  f.env.native=async args=>args[0]==="count"?{count:1,preview}:{ok:true};
  const result=await performScan(plan,{...f.env,onProgress:e=>events.push(e)});
  assert.equal(result.ok,true);
  assert.equal(events.filter(e=>e.type==="frame").length,2);
  assert.equal(events.find(e=>e.type==="frame").preview.detections.filter(p=>p.counted).length,1);
  assert.deepEqual(f.finishes[0].counts,[{label:"Floor",count:1},{label:"Bar",count:1}]);
  assert.ok(!JSON.stringify(f.finishes).includes(preview.jpeg));
});
test("malformed or inconsistent previews are not presented as real detections",async()=>{
  const {validPreview}=await import("./lib.mjs");
  const p={jpeg:"/9j/2Q==",width:1000,height:560,detections:[{x:.2,y:.4,counted:true}]};
  assert.equal(validPreview(p,2),null);
  assert.equal(validPreview({...p,detections:[{x:-1,y:.4,counted:true}]},1),null);
  assert.equal(validPreview(p,1).detections.length,1);
});
