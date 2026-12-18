import {test} from "node:test";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import assert from "node:assert/strict";
import {createDesktopAuthorization,DESKTOP_ORIGIN} from "./desktop-session.mjs";
import {readRunnerSetup,saveRunnerSetup} from "./runner-setup.mjs";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const operator={userId:"staff-1",name:"Sound Operator",role:"server",modules:["server","upload"],occupancy:false,configureOccupancy:false,localSettings:false,configureRunner:false,runnerStatus:false};
test("desktop accepts only validated permission grants, expires local access and rotates challenge at sign-out",async()=>{
  let now=1000;
  const auth=createDesktopAuthorization({now:()=>now,fetcher:async(url,options)=>{
    assert.equal(url,DESKTOP_ORIGIN+"/api/desktop/validate");assert.equal(options.redirect,"error");
    const payload=JSON.parse(options.body);assert.equal(payload.challenge,auth.challenge);
    return payload.grant==="valid-server-grant-1234"?Response.json({actor:operator,expiresAt:now+120000}):new Response("",{status:401});
  }});
  assert.equal(auth.active(),null);
  assert.equal(await auth.accept("invalid-but-long-enough"),false);
  assert.equal(await auth.accept("valid-server-grant-1234"),true);
  assert.deepEqual(auth.active().modules,["server","upload"]);
  assert.equal(auth.active().occupancy,false);
  now+=120001;assert.equal(auth.active(),null);
  let challenge=auth.challenge;auth.clear();assert.notEqual(auth.challenge,challenge);
});
test("a revoked pending verification cannot restore the desktop session",async()=>{
  let release;
  const auth=createDesktopAuthorization({now:()=>1000,fetcher:()=>new Promise(r=>{release=r})});
  const pending=auth.accept("valid-server-grant-1234");
  auth.clear();release(Response.json({actor:operator,expiresAt:121000}));
  assert.equal(await pending,false);assert.equal(auth.active(),null);
});
test("runner setup stores returned device secret privately without returning it to UI, preserves previous settings",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"flo-runner-"));
  const path=join(dir,"local-runner.config.json");
  try{
    await writeFile(path,JSON.stringify({cacheRoot:"/keep/cache",bindPort:4422,token:"old",deviceId:"old-id",obsPassword:"old-password"}));
    const cfg=await saveRunnerSetup({label:"Booth",obsHost:"127.0.0.1",obsPort:4455,obsPassword:"",code:"ABCD2345"},{path,fetcher:async(url,options)=>{
      assert.equal(url,DESKTOP_ORIGIN+"/api/agent/v1/display-devices/pair");
      assert.equal(JSON.parse(options.body).kind,"led_runner");
      return Response.json({token:"new-token",deviceId:"new-id"});
    }});
    assert.equal(cfg.paired,true);assert.equal(cfg.passwordSaved,true);assert.equal(cfg.bindPort,4422);
    assert.ok(!("token" in cfg)&&!("obsPassword" in cfg));
    const saved=JSON.parse(await readFile(path,"utf8"));
    assert.equal(saved.token,"new-token");assert.equal(saved.cacheRoot,"/keep/cache");assert.equal(saved.obsPassword,"old-password");
    const old=await readFile(path,"utf8");
    await assert.rejects(saveRunnerSetup({label:"Booth",obsHost:"invalid/path",obsPort:4455,obsPassword:"",code:""},{path}));
    assert.equal(await readFile(path,"utf8"),old);
    assert.equal((await readRunnerSetup(path)).paired,true);
  }finally{await rm(dir,{recursive:true,force:true})}
});

test("desktopAuthorize passes only validated Runner configuration permission to the native host", async()=>{
  // Exercise the real endpoint branch without starting a LAN service.
  const source=readFileSync(new URL("./index.mjs",import.meta.url),"utf8");
  const branch=source.split('if(input.action==="desktopAuthorize"){')[1]?.split('if(input.action==="updateCheck")')[0];
  assert.ok(branch);
  const admin={...operator,userId:"admin-1",role:"admin",modules:["wall"],configureRunner:true};
  const fixtures=new Map([["valid-admin-grant-12345",admin],["valid-server-grant-1234",operator]]);
  const desktop=createDesktopAuthorization({now:()=>1000,fetcher:async(_url,{body})=>{
    const actor=fixtures.get(JSON.parse(body).grant);
    return actor?Response.json({actor,expiresAt:121000}):new Response("",{status:401});
  }});
  const authorize=runInNewContext("(async input=>{"+branch+")",{
    desktop,clearAuthorizationState:async()=>{},refreshWall:async()=>{},lastAuthorizedActor:null
  });
  const req=grant=>authorize({grant,role:"admin",configureRunner:true});
  const allowed=await req("valid-admin-grant-12345");
  assert.equal(allowed.ok,true);
  assert.equal(allowed.actor.configureRunner,true);
  assert.equal("userId" in allowed.actor,false);
  const restricted=await req("valid-server-grant-1234");
  assert.equal(restricted.ok,true);
  assert.equal(restricted.actor.configureRunner,false);
  const unverified=await req("invalid-server-grant-1234");
  assert.equal(unverified.ok,false);
  assert.equal(unverified.actor,undefined);
});
