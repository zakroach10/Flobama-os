import test from "node:test";
import assert from "node:assert/strict";
import { acquirePerformer, followPerformer, createStageDirector, sameMacEcammHost } from "./stage-director.mjs";
import { stageEcamm } from "./stage-ecamm.mjs";
import { createEcammClient } from "../local-runner/lib/ecamm/client.mjs";

const A="00000000-0000-0000-0000-000000000001", B="00000000-0000-0000-0000-000000000002";
const dot=(x,y=.45)=>({x,y});
function fake() {
  let now=10000,user="zak",stateOverride={},beforeTake=null;
  const workers=[], cuts=[];
  const state=()=>({connected:true,host:"127.0.0.1:9388",uuid:"rehearsal",lastSuccessAt:new Date(now).toISOString(),broadcast:{active:false,kind:"idle"},
    info:{previewMode:true,buttonLabel:"Record",currentSceneId:A},
    lists:{scenes:[{id:A,label:"Wide"},{id:B,label:"Tight"}]},...stateOverride});
  const stage=createStageDirector({nativePath:"fake",now:()=>now,authorized:()=>user,
    startNative(options){const worker={...options,stopped:false,stop(){worker.stopped=true;}};workers.push(worker);return worker;},
    readEcamm:async()=>state(),takeEcamm:async({scene,permit})=>{beforeTake?.();if(!permit())throw Error("Expired");cuts.push(scene);}});
  const show=(i,boxes=[dot(.5)])=>workers[i].onFrame({capturedAtMs:now,preview:{jpeg:"example",detections:boxes}});
  return {stage,workers,cuts,show,advance:n=>now+=n,setUser:u=>user=u,setState:s=>stateOverride=s,race:f=>beforeTake=f};
}
const setup=()=>({sources:["Camera left","Camera right"]});
const take=()=>({index:1,mapping:[A,B],confirmation:"OFF_AIR_SCENE_MAPPING"});

test("performer lock stops on crossing and never reacquires a lost person",()=>{
  let lock=acquirePerformer([dot(.3),dot(.8)],dot(.3),1000);
  assert.equal(lock.status,"locked");
  lock=followPerformer(lock,[dot(.39),dot(.8)],1200);assert.equal(lock.status,"locked");
  lock=followPerformer(lock,[dot(.4),dot(.45)],1400);assert.equal(lock.status,"holding");
  lock=followPerformer(lock,[dot(.44)],1500);assert.equal(lock.status,"holding");
  lock=followPerformer(lock,[dot(.46)],2300);assert.equal(lock.status,"lost");
  assert.equal(followPerformer(lock,[dot(.46)],2500).status,"lost");
  assert.equal(acquirePerformer([dot(.3),dot(.31)],dot(.3),0),null);
});
test("two independent fresh local feeds; no authorization, no frame",()=>{
  const f=fake();
  assert.equal(f.stage.start({sources:["CAM","cam"]}).ok,false);
  assert.equal(f.stage.start(setup()).ok,true);
  assert.deepEqual(f.workers.map(r=>r.source),setup().sources);
  f.show(0);f.show(1,[dot(.2)]);
  const ids=f.stage.ping().map(r=>r.frameId);assert.notEqual(...ids);
  assert.equal(f.stage.lock({index:1,frameId:ids[1],x:.2,y:.45}).ok,true);
  assert.equal(f.stage.ping()[0].lock,null);
  assert.equal(f.stage.ping()[1].lock.status,"locked");
  f.setUser(null);assert.equal(f.stage.frame(ids[1]),null);assert.ok(f.workers.every(w=>w.stopped));
});
test("manual Take requires fresh paired feeds and explicit Preview Mode",async()=>{
  const f=fake();f.stage.start(setup());f.show(0);
  assert.equal((await f.stage.take(take())).ok,false);
  f.show(1);assert.equal((await f.stage.take({...take(),confirmation:null})).ok,false);
  f.setState({broadcast:{active:true,kind:"recording"}});assert.equal((await f.stage.take(take())).ok,false);
  f.setState({info:{previewMode:false,buttonLabel:"Record",currentSceneId:A}});assert.equal((await f.stage.take(take())).ok,false);
  f.setState({});assert.equal((await f.stage.take(take())).ok,true);assert.deepEqual(f.cuts,[B]);
  f.advance(1500);assert.equal((await f.stage.take(take())).ok,false);
});
test("a dropped feed or changed account cannot take a queued scene",async()=>{
  const f=fake();f.stage.start(setup());f.show(0);f.show(1);f.race(()=>f.setUser("different"));
  assert.equal((await f.stage.take(take())).ok,false);assert.deepEqual(f.cuts,[]);
  f.setUser("zak");f.advance(5600);assert.deepEqual(f.stage.ping(),[]);assert.ok(f.workers.every(w=>w.stopped));
});
test("rejects non-local and non-pin-able hosts",()=>{
  for(const host of ["remote.local:9388","10.0.0.175:9999","127.0.0.1:99999","127.0.0.1:80/path"])
    assert.equal(sameMacEcammHost(host,{}),null);
  assert.equal(sameMacEcammHost("127.0.0.1:9388",{}),"127.0.0.1:9388");
});
test("Ecamm adapter checks live state again, makes one Take and confirms it",async()=>{
  const seen=[];
  let current=A;
  const link=stageEcamm({runnerPort:()=>4173,loadClient:async()=>({createEcammClient}),sleep:async()=>{},
    fetcher:async(url,options)=>{
      assert.equal(options.redirect,"error");
      const {pathname,searchParams}=new URL(url);seen.push(pathname);
      if(pathname==="/setScene"){current=searchParams.get("id");return new Response("Done");}
      return Response.json({PreviewMode:"yes",ButtonLabel:"Record",CurrentScene:current});
    }});
  await link.take({state:{host:"127.0.0.1:9388",uuid:"fixture"},from:A,scene:B,permit:()=>true});
  assert.deepEqual(seen,["/getInfo","/setScene","/getInfo"]);
  await assert.rejects(link.take({state:{host:"127.0.0.1:9388",uuid:"fixture"},from:A,scene:B,permit:()=>true}));
  assert.equal(seen.filter(e=>e==="/setScene").length,1);
});
