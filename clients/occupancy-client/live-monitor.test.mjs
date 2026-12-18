import test from "node:test";
import assert from "node:assert/strict";
import { createLiveMonitor,cropLiveFrame } from "./live-monitor.mjs";

const image={jpeg:"/9j/2Q==",width:1000,height:560,detections:[{x:.1,y:.3,counted:true},{x:.7,y:.5,counted:true}]};
function fixture(){
  let clock=10000,window=true,idle=true,unknown=false,helper=true,cloudAllowed=true,cloudFail=false;
  const workers=[],requests=[];
  const monitor=createLiveMonitor({
    nativePath:"/native",now:()=>clock,isWindowOpen:()=>window,
    checkLocal:async()=>({helperReady:helper,...(unknown?{localReady:false,ecammActive:false,localReason:"Local Runner unreachable"}:idle?{localReady:true,ecammActive:false,ecammUuid:"runner"}:{localReady:false,ecammActive:true,localReason:"Ecamm recording"})}),
    remoteRequest:async payload=>{
      requests.push(payload);
      if(cloudFail)throw Error("offline");
      const sourceKey=payload.sourceKey||"a";
      return {allowed:cloudAllowed&&(payload.passive===true||!!payload.ecammUuid||payload.scanMode==="operator-pause"&&!!payload.runId&&!!payload.revision),sourceKey,source:"NDI-"+sourceKey,cameras:[{key:"a",title:"Room"},{key:"b",title:"Bar"}],reason:cloudAllowed?null:"Ecamm active"};
    },
    startNative:options=>{const worker={...options,stopped:false,stop(){this.stopped=true}};workers.push(worker);return worker},
  });
  return {monitor,workers,requests,setTime:t=>{clock=t},advance:n=>{clock+=n},now:()=>clock,setWindow:v=>window=v,setIdle:v=>idle=v,setUnknown:v=>unknown=v,setHelper:v=>helper=v,setCloud:v=>cloudAllowed=v,failCloud:v=>cloudFail=v};
}
async function start(f){await f.monitor.checkCloudNow();f.monitor.setRequested(true);await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();return f.workers.at(-1);}
test("registered camera live view works independently of movement authorization",async()=>{
  const f=fixture();const worker=await start(f);
  assert.equal(worker.source,"NDI-a");
  assert.equal(f.monitor.state().active,true);
  worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});
  const frame=f.monitor.frame(0).frame;
  assert.equal(frame.count,2);
  assert.equal(f.monitor.frame(frame.id).unchanged,true);
  assert.ok(f.requests.every(p=>p.operation==="monitor"&&!JSON.stringify(p).includes(image.jpeg)));
});
test("recording, window close, and stale cloud authorization clear the live image",async()=>{
  const f=fixture();let worker=await start(f);
  worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});
  f.setIdle(false);await f.monitor.checkLocalNow();
  assert.equal(worker.stopped,true);assert.equal(f.monitor.frame(0).frame,null);
  f.setIdle(true);f.advance(2500);await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  worker=f.workers.at(-1);assert.equal(worker.stopped,false);
  f.advance(5000);f.monitor.reconcile();assert.equal(worker.stopped,true);assert.equal(f.monitor.state().active,false);
  await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();worker=f.workers.at(-1);
  f.setWindow(false);f.monitor.reconcile();assert.equal(worker.stopped,true);assert.equal(f.monitor.state().requested,false);
});
test("server refusal never spawns a receiver",async()=>{
  const f=fixture();f.setCloud(false);await start(f);
  assert.equal(f.workers.length,0);assert.equal(f.monitor.state().active,false);
});
test("scan camera overrides live selection and resumes the prior monitor afterward",async()=>{
  const f=fixture();const first=await start(f);
  f.monitor.select("b");await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(first.stopped,true);
  const second=f.workers.at(-1);assert.equal(second.source,"NDI-b");
  f.monitor.setScan({sourceKey:"a",source:"NDI-a"});await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(second.stopped,true);assert.equal(f.workers.at(-1).source,"NDI-a");
  assert.equal(f.monitor.state().scanCamera,true);
  f.monitor.setScan(null);await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(f.workers.at(-1).source,"NDI-b");
});
test("live frame can be cropped into a zone without double-counting outside detections",()=>{
  const f={preview:image,count:2};
  const left=cropLiveFrame(f,0,.5),right=cropLiveFrame(f,.5,1);
  assert.equal(left.count,1);assert.equal(right.count,1);
  assert.deepEqual(left.preview.detections.map(d=>d.counted),[true,false]);
  assert.deepEqual(right.preview.detections.map(d=>d.counted),[false,true]);
  assert.equal(left.preview.jpeg,image.jpeg);assert.equal(image.detections[1].counted,true);
});
test("old captured frames and stopped receivers cannot leave visible dots",async()=>{
  const f=fixture();const worker=await start(f);
  worker.onFrame({count:2,preview:image,capturedAtMs:f.now()-4000});
  assert.equal(f.monitor.frame(0).frame,null);
  worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});assert.equal(f.monitor.frame(0).frame.count,2);
  f.monitor.setRequested(false);worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});
  assert.equal(f.monitor.frame(0).frame,null);
});
test("live scan counts three fresh, separated frames and returns one zone median",async()=>{
  const f=fixture();const worker=await start(f);
  worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});
  const pending=f.monitor.countZone("NDI-a",0,.5,new AbortController().signal);
  let i=0;
  const timer=setInterval(()=>{
    f.advance(300);i++;
    const preview=i===2?{...image,detections:[...image.detections,{x:.2,y:.7,counted:true}]}:image;
    worker.onFrame({count:preview.detections.length,preview,capturedAtMs:f.now()});
  },100);
  try{const result=await pending;assert.equal(result.count,1);assert.equal(result.preview.detections.filter(d=>d.counted).length,1);}
  finally{clearInterval(timer);}
});

test("stationary live NDI works with missing Local Runner but scan preview stays fail-closed",async()=>{
 const f=fixture(); f.setUnknown(true);
 const w=await start(f);assert.ok(w);assert.equal(f.monitor.state().active,true);assert.equal(f.monitor.state().ecammReady,false);
 assert.equal(f.requests.at(-1).passive,true);
 f.monitor.setScan({sourceKey:"a",source:"NDI-a"});await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
 assert.equal(w.stopped,true);assert.equal(f.monitor.state().active,false);
 assert.equal(f.requests.at(-1).passive,false);
});
test("missing native helper is not mistaken for an Ecamm-only problem",async()=>{
 const f=fixture();f.setUnknown(true);f.setHelper(false);await start(f);
 assert.equal(f.workers.length,0);assert.equal(f.monitor.state().helperReady,false);
});

test("manual scan preview with recording telemetry is scoped to the current run",async()=>{
  const f=fixture();f.setIdle(false);
  f.monitor.setScan({sourceKey:"a",source:"NDI-a",id:"current-run",revision:"r1",scanMode:"operator-pause"});
  await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(f.monitor.state().active,true);
  assert.deepEqual(f.requests.at(-1),{operation:"monitor",passive:false,sourceKey:"a",scanMode:"operator-pause",runId:"current-run",revision:"r1"});
  const worker=f.workers.at(-1);
  f.monitor.setScan(null);assert.equal(worker.stopped,true);
  f.monitor.setRequested(true);await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(f.monitor.state().active,false,"standalone Live AI still has its own recording pause");
});

test("projector and TV detections are removed only within the designated boxes",()=>{
  const detections=[{x:.12,y:.20,counted:true},{x:.70,y:.19,counted:true},{x:.70,y:.68,counted:true},{x:.52,y:.61,counted:true}];
  const masks=[{left:.08,top:.12,right:.29,bottom:.33},{left:.64,top:.10,right:.86,bottom:.31}];
  const filtered=cropLiveFrame({preview:{...image,detections}},0,1,masks);
  assert.equal(filtered.count,2);
  assert.deepEqual(filtered.preview.detections.map(p=>p.counted),[false,false,true,true]);
});

test("sweep shows the live video without a count while moving and filters the settled view",async()=>{
  const f=fixture();f.monitor.setScan({sourceKey:"a",source:"NDI-a",id:"r",revision:"v",scanMode:"operator-pause"});
  await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();const worker=f.workers.at(-1);
  worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});
  assert.equal(f.monitor.frame(0).frame.count,null);
  f.advance(100);f.monitor.setScanZone({left:0,right:1,screenMasks:[{left:0,top:0,right:.3,bottom:.5}]});
  assert.equal(f.monitor.frame(0).frame.count,null,"an earlier position cannot be scored using the new mask");
  f.advance(100);worker.onFrame({count:2,preview:image,capturedAtMs:f.now()});
  assert.equal(f.monitor.frame(0).frame.count,1);
});

test("camera setup previews the configured camera, not the former selected source",async()=>{
  const f=fixture();await start(f);
  assert.equal(f.monitor.select("b"),true);assert.equal(f.monitor.state().selectedKey,"b");
  f.monitor.setCalibrationKey("a");await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(f.monitor.state().selectedKey,"a");
  assert.equal(f.monitor.select("b"),false);
  assert.equal(f.workers.at(-1).source,"NDI-a");
  f.monitor.setCalibrationKey(null);await f.monitor.checkLocalNow();await f.monitor.checkCloudNow();
  assert.equal(f.monitor.state().selectedKey,"b");
});
