import {test} from "node:test";
import assert from "node:assert/strict";
import {readRunnerStatus,describeRunnerCache,CLOUD_MODULES} from "./venue-desktop.mjs";
import {readFile} from "node:fs/promises";
test("runner status is read-only loopback and exposes only approved data",async()=>{
  const state=await readRunnerStatus(4173,async(url,options)=>{
    assert.equal(url,"http://127.0.0.1:4173/status");
    assert.equal(options.redirect,"error");
    return Response.json({connected:true,obsConnected:true,programScene:"Main",ecamm:{connected:true,host:"secret"},token:"secret"});
  });
  assert.deepEqual(state,{reachable:true,connected:true,obsConnected:true,programScene:"Main",ecammConnected:true,cache:null});
});
test("runner status fails closed on wrong port, response, or missing service",async()=>{
  const fail=await readRunnerStatus(0,()=>{throw Error("must not fetch")});
  assert.equal(fail.reachable,false);
  assert.equal((await readRunnerStatus(4173,async()=>Response.json({ok:true}))).reachable,false);
  assert.equal((await readRunnerStatus(4173,async()=>{throw Error("offline")})).reachable,false);
});
test("native bridge and desktop module allowlist agree",async()=>{
  const swift=await readFile(new URL("./macos/ui.swift",import.meta.url),"utf8");
  const html=await readFile(new URL("./local-ui.html",import.meta.url),"utf8");
  assert.ok(swift.includes("WKScriptMessageHandlerWithReply"));
  assert.ok(swift.includes("/api/desktop/native-auth"));
  assert.ok(swift.includes("/api/desktop/venue"));
  assert.ok(swift.includes("SecItemCopyMatching"));
  assert.ok(!swift.includes("cloudWeb"));
  assert.ok(!swift.includes("showModule("));
  const bridge=await readFile(new URL("./venue-ui.js",import.meta.url),"utf8");
  for(const key of Object.keys(CLOUD_MODULES))assert.ok(new RegExp("\\b"+key+"\\b").test(bridge),key);
  for(const match of html.matchAll(/data-module="([^"]+)"/g))assert.ok(Object.hasOwn(CLOUD_MODULES,match[1]),match[1]);
});
test("an unpaired desktop opens without network credentials and rejects hardware operations",async()=>{
  const {mkdtemp,writeFile,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const {spawn}=await import("node:child_process");
  const {setTimeout:delay}=await import("node:timers/promises");
  const dir=await mkdtemp(join(tmpdir(),"flobama-desktop-"));
  const cfg=join(dir,"config.json");
  await writeFile(cfg,JSON.stringify({apiBase:"https://flobama-os.vercel.app",token:"",occupancyEnabled:false,runnerPort:1}));
  const child=spawn(process.execPath,[new URL("./index.mjs",import.meta.url).pathname,cfg],{stdio:"ignore"});
  const done=new Promise(resolve=>child.once("exit",resolve));
  try{
    let url;
    for(let i=0;i<50&&!url;i++){try{url=JSON.parse(await readFile(join(dir,"ui.json"),"utf8")).url;}catch{await delay(100);}}
    assert.ok(url);
    const state=await (await fetch(url+"state")).json();
    assert.equal(state.stageAllowed,false);
    assert.equal(state.occupancy,undefined);
    assert.equal((await fetch(url+"stage-state")).status,403);
    const control=async body=>(await fetch(url+"control",{method:"POST",headers:{origin:new URL(url).origin,"content-type":"application/json"},body:JSON.stringify(body)})).json();
    assert.equal((await control({action:"arm",confirmation:"ISOLATED",hours:1})).ok,false);
    assert.equal((await control({action:"stageStart",sources:["A","B"],confirmation:"OFF_AIR_REHEARSAL"})).ok,false);
    assert.equal((await control({action:"stageTake",confirmation:"OFF_AIR_SCENE_MAPPING"})).ok,false);
    assert.equal((await control({action:"occupancyToggle",enabled:true})).ok,false);
    assert.equal((await control({action:"openModule",module:"upload"})).ok,false);
    assert.equal((await control({action:"runnerSetupRead"})).ok,false);
    assert.equal((await control({action:"desktopAuthorize",grant:"fake"})).ok,false);
    assert.equal(state.desktop,null);
    assert.equal((await control({action:"openModule",module:"../../secret"})).ok,false);
  }finally{child.kill("SIGTERM");await done;await rm(dir,{recursive:true,force:true});}
});

test("cache telemetry summarizes actual runner downloads without exposing asset IDs or errors",()=>{
  const input={cacheBytes:1234,cacheLimitBytes:40000,assetsReady:6,assetsPending:2,downloads:{secret:{received:5,total:10},other:{received:15,total:30}}};
  assert.deepEqual(describeRunnerCache(input),{bytes:1234,limit:40000,ready:6,pending:2,active:2,progress:50});
  assert.equal(describeRunnerCache({...input,downloads:{bad:{error:"secret"}}}).progress,null);
  assert.equal(describeRunnerCache({...input,cacheBytes:-1}),null);
  assert.equal(describeRunnerCache({}),null);
});

test("Stage source discovery uses the local helper without querying Ecamm", async()=>{
  const {runInNewContext}=await import("node:vm");
  const src=await readFile(new URL("./index.mjs",import.meta.url),"utf8");
  const cut=src.split('if(input.action==="stageDiscover"){')[1].split('if(input.action==="stageStart"){')[0];
  const input={action:"stageDiscover"};
  let calls=0;
  const ctx={input,user:"fixture",stageActor:()=>"fixture",helperAvailable:true,stageDiscoveryBusy:false,
    config:{nativePath:"fixture"},shutdown:new AbortController(),
    discoverStageSources:async()=>{calls++;return {sources:["West PTZ","East PTZ"]};},
    rehearsalEcamm:{read:()=>{throw new Error("Discovery must not read Ecamm");}}};
  const result=await runInNewContext("(async()=>{"+cut+")()",ctx);
  assert.equal(result.ok,true);assert.deepEqual([...result.sources],["West PTZ","East PTZ"]);
  assert.equal(calls,1);
  ctx.helperAvailable=false;
  const missing=await runInNewContext("(async()=>{"+cut+")()",ctx);
  assert.match(missing.message,/Set up \/ repair NDI/);assert.equal(calls,1);
});
