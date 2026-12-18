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

test("connection errors reveal safe, actionable server guidance without raw response secrets",async()=>{
  const {createApi,connectionError}=await import("./lib.mjs");
  const config={apiBase:"https://example.test",token:"secret-token"};
  for(const [status,body,expected] of [
    [401,{error:"Invalid occupancy client credential."},/HTTP 401.*Generate a new/],
    [503,{error:"Occupancy migration or database unavailable."},/HTTP 503.*migration/],
    [503,{error:"Occupancy settings unavailable."},/HTTP 503.*settings/],
    [500,{error:"raw-secret-token"},/HTTP 500.*availability/],
    [307,{},/redirected/],
  ]){
    const api=createApi(config,{fetcher:async()=>new Response(JSON.stringify(body),{status})});
    await assert.rejects(api({operation:"poll",localReady:false}),error=>{
      assert.match(connectionError(error),expected);
      assert.ok(!error.message.includes(config.token));return true;
    });
  }
});
test("DNS, timeout, TLS and invalid response diagnostics are distinct and sanitized",async()=>{
  const {createApi,connectionError}=await import("./lib.mjs");
  const config={apiBase:"https://example.test",token:"secret-token"};
  for(const [error,expected] of [
    [Object.assign(new Error("secret-token"),{name:"TimeoutError"}),/timed out/],
    [new Error("secret-token",{cause:{code:"ENOTFOUND"}}),/resolved/],
    [new Error("secret-token",{cause:{code:"CERT_HAS_EXPIRED"}}),/certificate/],
  ]){
    const api=createApi(config,{fetcher:async()=>{throw error}});
    await assert.rejects(api({operation:"poll",localReady:false}),e=>{assert.match(connectionError(e),expected);assert.ok(!e.message.includes(config.token));return true});
  }
  await assert.rejects(createApi(config,{fetcher:async()=>new Response("<html>")})({operation:"poll",localReady:false}),/unreadable response/);
});

test("local runner outage is distinct from missing helper and active recording",async()=>{
 const {localEcammStatus}=await import("./lib.mjs");
 const config={nativePath:"/fake",runnerPort:4173};
 const options={platform:"darwin",checkHelper:async()=>{},fetcher:async()=>{throw Error("unreachable")}};
 const missing=await localEcammStatus(config,options);assert.equal(missing.helperReady,true);assert.equal(missing.localReady,false);assert.match(missing.localReason,/unreachable/);
 const noHelper=await localEcammStatus(config,{...options,checkHelper:async()=>{throw Error()}});assert.equal(noHelper.helperReady,false);
 const active=await localEcammStatus(config,{...options,fetcher:async()=>new Response(JSON.stringify({ecamm:{connected:true,lastSuccessAt:new Date().toISOString(),info:{buttonLabel:"Stop Recording"},broadcast:{active:true}}}))});
 assert.equal(active.ecammActive,true);assert.equal(active.localReady,false);
});

test("manual pause is explicit, expires, and does not require an Ecamm runner",async()=>{
  const {localInterlock,OPERATOR_SCAN_MODE}=await import("./lib.mjs");
  const now=Date.now(); const arm={externalControllersIsolated:true,armedUntil:new Date(now+3600000).toISOString()};
  const run=(a,helper=async()=>{})=>localInterlock({interlockPath:"unused",nativePath:"unused"},now,{
    platform:"darwin",readArm:async()=>JSON.stringify(a),checkHelper:helper,
  });
  assert.equal((await run(arm)).localReady,false,"old arm records cannot authorize the new mode");
  const next={...arm,scanMode:OPERATOR_SCAN_MODE};
  assert.deepEqual(await run(next),{localReady:true,scanMode:OPERATOR_SCAN_MODE});
  assert.equal((await run({...next,armedUntil:new Date(now).toISOString()})).localReady,false);
  assert.equal((await run(next,async()=>{throw Error("missing")})).localReady,false);
});

test("six ordered close-up zones settle, count once each, and then return",async()=>{
  const f=fixture();const zones=Array.from({length:6},(_,i)=>({label:"Area "+(i+1),preset:i+21,left:0.15,right:0.85}));
  const result=await performScan({...plan,zones},f.env);
  assert.equal(result.ok,true);
  assert.deepEqual(f.moves.filter(x=>x[0]==="recall").map(x=>Number(x[2])),[21,22,23,24,25,26,9]);
  assert.deepEqual(f.finishes[0].counts,zones.map(z=>({label:z.label,count:5})));
});

test("all zones validate before the first move",async()=>{
  const f=fixture();const bad={...plan,zones:[plan.zones[0],{...plan.zones[1],preset:100}]};
  assert.equal((await performScan(bad,f.env)).ok,false);assert.deepEqual(f.moves,[]);
});

test("manual Disable Scans aborts before any subsequent movement or publishing a total",async()=>{
  const f=fixture();const controller=new AbortController();
  const result=await performScan(plan,{...f.env,signal:controller.signal,onProgress(event){if(event.type==="frame")controller.abort(new Error("Scans disabled"));}});
  assert.equal(result.ok,false);
  assert.deepEqual(f.moves.map(m=>m[0]),["recall","count"]);
  assert.ok(!f.finishes[0].counts);
});

test("retained room subtotal is independent of people leaving the current camera view",async()=>{
  const {sweepSubtotal}=await import("./lib.mjs");
  const retained=[{label:"Front",count:12},{label:"Back",count:8}];
  assert.equal(sweepSubtotal(retained,"scanning"),20);
  assert.equal(sweepSubtotal(retained,"complete"),20);
  assert.equal(sweepSubtotal(retained,"interrupted"),20,"partial counts remain visible but not published");
  assert.equal(sweepSubtotal([],"idle"),null);
});

test("room sweep passes screen masks to the three-frame count before saving",async()=>{
  const f=fixture();
  const mask={left:.12,top:.03,right:.43,bottom:.4};
  const zones=[{...plan.zones[0],screenMasks:[mask]},plan.zones[1]];
  const result=await performScan({...plan,zones},f.env);
  assert.equal(result.ok,true);
  assert.deepEqual(f.moves.find(m=>m[0]==="count").slice(4),["0.12","0.03","0.43","0.4"]);
  assert.equal(Object.hasOwn(f.finishes[0].counts[0],"screenMasks"),false);
  const blocked=fixture();
  assert.equal((await performScan({...plan,zones:[{...zones[0],screenMasks:[{...mask,bottom:0}]},zones[1]]},blocked.env)).ok,false);
  assert.deepEqual(blocked.moves,[]);
});

const ref=Array.from({length:96},(_,i)=>(i*73+i*i*23)%170+42);
const lit=ref.map((v,i)=>Math.round(v*.82+23+(i%5)));
const wrong=[...ref].reverse();
const black=Array(96).fill(5);

test("framing rejects a black feed and a different scene, tolerating brightness and sparse changes",async()=>{
  const {framingMatches,usableFraming,savedSweepReferences}=await import("./lib.mjs");
  assert.equal(usableFraming(black),false);
  assert.equal(framingMatches(ref,lit),true);
  assert.equal(framingMatches(ref,wrong),false);
  assert.equal(framingMatches(ref,black),false);
  const run={...plan,sourceKey:"floor",returnPreset:1};
  const record={sourceKey:"floor",target:plan.source,returnPreset:1,views:plan.zones.map(z=>({...z,framing:ref}))};
  assert.equal(savedSweepReferences(record,run).size,2);
  assert.equal(savedSweepReferences(record,{...run,source:"new camera"}),null);
  assert.equal(savedSweepReferences(record,{...run,zones:[...run.zones].reverse()}),null);
});

test("dark and wrongly framed counts never publish; slow settling gets one fresh capture",async()=>{
  const f=fixture(),references=new Map([[1,ref],[2,ref],[9,ref]]);
  let calls=0;
  const native=async args=>{
    if(args[0]!=="count")return f.env.native(args);
    const framing=++calls===1?black:lit;
    return {count:0,framing,sampleFramings:[framing,framing,framing]};
  };
  const result=await performScan(plan,{...f.env,native,references});
  assert.equal(result.ok,true);assert.equal(calls,4);
  assert.equal(f.finishes[0].counts.length,2);
  const g=fixture();
  const fail=await performScan(plan,{...g.env,references,native:async args=>args[0]==="count"?{count:0,framing:wrong,sampleFramings:[wrong,wrong,wrong]}:g.env.native(args)});
  assert.match(fail.reason,/Floor did not match/);
  assert.deepEqual(g.moves.map(a=>a[2]),["1"]);
  assert.equal(g.finishes[0].counts,undefined);
});

test("a mismatched return position blocks publishing an otherwise complete count",async()=>{
  const f=fixture(),references=new Map([[1,ref],[2,ref],[9,wrong]]);
  const result=await performScan(plan,{...f.env,references,native:async args=>args[0]==="count"?{count:0,framing:lit,sampleFramings:[lit,lit,lit]}:f.env.native(args)});
  assert.match(result.reason,/Return position did not match/);
  assert.equal(f.finishes[0].counts,undefined);
  const g=fixture();assert.equal((await performScan(plan,{...g.env,references:null})).ok,false);
  assert.deepEqual(g.moves,[]);
});
