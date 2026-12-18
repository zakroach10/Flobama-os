import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { validPreview, connectionError, OPERATOR_SCAN_MODE, maskedPoint, usableFraming } from "./lib.mjs";

const LOCAL_TTL=1800, CLOUD_TTL=4500, FRAME_TTL=2500;
const MAX_LINE=1500000;
const RATES=new Set([2,5,8]);

export function startNativeLive({nativePath,source,fps,onFrame,onExit}) {
  const child=spawn(nativePath,["live",source,String(fps)],{stdio:["ignore","pipe","pipe"]});
  let line="",stderr="",ended=false,stopped=false;
  function done(reason){if(ended)return;ended=true;onExit(stopped?"Live AI stopped.":reason);}
  child.stdout.setEncoding("utf8");
  child.stdout.on("data",chunk=>{
    line+=chunk;
    for(;;){
      const nl=line.indexOf("\n");
      if(nl<0)break;
      if(nl>MAX_LINE){child.kill("SIGKILL");return;}
      const raw=line.slice(0,nl);line=line.slice(nl+1);
      try{
        const data=JSON.parse(raw);
        if(!Number.isInteger(data.count)||data.count<0||data.count>2000||!Number.isFinite(data.capturedAtMs))continue;
        const preview=validPreview(data.preview,data.count);
        if(preview&&preview.detections.every(dot=>dot.counted))onFrame({count:data.count,preview,capturedAtMs:data.capturedAtMs,framing:usableFraming(data.framing)?data.framing:null});
      }catch{/* Incomplete or malformed frames are never displayed. */}
    }
    if(line.length>MAX_LINE)child.kill("SIGKILL");
  });
  child.stderr.on("data",chunk=>{stderr=(stderr+chunk.toString()).slice(-256)});
  child.on("error",()=>done("Unable to launch the native NDI/Vision helper."));
  child.on("close",code=>done(stderr.trim()||"NDI live receiver exited ("+code+")."));
  return {stop(){stopped=true;child.kill("SIGKILL")}};
}

export function cropLiveFrame(frame,left,right,masks=[]){
  if(!frame?.preview||!(left>=0&&left<right&&right<=1))return null;
  const detections=frame.preview.detections.map(dot=>({...dot,counted:dot.x>=left&&(dot.x<right||(right===1&&dot.x<=1))&&!maskedPoint(dot,masks)}));
  return {count:detections.filter(dot=>dot.counted).length,preview:{...frame.preview,detections},...(frame.framing?{framing:frame.framing}:{})};
}

export function createLiveMonitor({nativePath,remoteRequest,checkLocal,isWindowOpen,now=Date.now,startNative=startNativeLive}) {
  let cameras=[],selected=null,calibrationKey=null,requested=false,scan=null,scanZone=null,scanZoneAt=0,scanPreview=false,fps=5,serial=0;
  let local=null,cloud=null,worker=null,latest=null,startedAt=0,retryAt=0,generation=0,lastCloudAttempt=0,localBusy=false,cloudBusy=false;
  let reason="Choose a camera and start Live AI.",fallbackHold=false;
  const key=()=>scan?.sourceKey??calibrationKey??selected;
  const demand=()=>requested||Boolean(scan&&scanPreview);
  const localFresh=()=>local&&now()-local.at<LOCAL_TTL;
  const freshLocal=()=>localFresh()&&local.localReady;
  const manualScan=()=>scan?.scanMode===OPERATOR_SCAN_MODE&&Boolean(scan.runId&&scan.revision);
  const localAllows=()=>localFresh()&&local.helperReady===true&&(manualScan()||!local.ecammActive&&(!scan||freshLocal()));
  const allowed=()=>isWindowOpen()&&demand()&&!fallbackHold&&localAllows()&&cloud?.allowed&&now()-cloud.at<CLOUD_TTL&&
    cloud.sourceKey===key()&&(!scan||cloud.source===scan.source&&cloud.passive===false&&(manualScan()?cloud.runId===scan.runId:cloud.ecammUuid===local.ecammUuid));
  function halt(message) {
    const previous=worker;worker=null;latest=null;
    if(previous)previous.stop();
    reason=message;
  }
  function invalidate(message){generation++;cloud=null;lastCloudAttempt=0;retryAt=0;halt(message)}
  function setRequested(value) {
    requested=Boolean(value);
    if(!requested){scanPreview=false;invalidate("Live AI stopped.");}
    else{if(scan)scanPreview=true;invalidate("Checking NDI camera availability…");}
  }
  function select(sourceKey) {
    if(scan||calibrationKey||!cameras.some(c=>c.key===sourceKey))return false;
    if(selected!==sourceKey){selected=sourceKey;invalidate("Switching NDI camera…");}
    return true;
  }
  function setCalibrationKey(sourceKey){
    if(calibrationKey===sourceKey)return;
    calibrationKey=sourceKey;
    invalidate("Switching to the configured scan camera…");
  }
  function setRate(value) {
    if(!RATES.has(value))return false;
    if(fps!==value){fps=value;generation++;retryAt=0;halt("Updating live analysis rate…")}
    return true;
  }
  function setScan(run) {
    const before=key(),wasScanning=Boolean(scan),previousRun=scan?.runId;
    scan=run?.sourceKey&&run?.source?{sourceKey:run.sourceKey,source:run.source,scanMode:run.scanMode,runId:run.id,revision:run.revision}:null;
    scanPreview=Boolean(scan);scanZone=null;
    if(before!==key()||Boolean(scan)!==wasScanning||scan?.runId!==previousRun||scan&&cloud?.source!==scan.source)invalidate("Switching live monitor to scan camera…");
    else if(!demand())halt("Live AI stopped.");
  }
  function reset() {
    requested=false;scanPreview=false;scan=null;scanZone=null;selected=null;calibrationKey=null;cameras=[];local=null;
    invalidate("Reconnect the live monitor.");
  }
  function reconcile(){
    if(!isWindowOpen()){
      if(requested||scanPreview||worker){requested=false;scanPreview=false;invalidate("Open the app and start Live AI again.");}
      return;
    }
    if(!demand()){halt("Live AI stopped.");return;}
    if(fallbackHold){halt("Using dedicated zone capture; live preview will resume shortly.");return;}
    if(!localAllows()){halt(local?.localReason||"Checking local NDI helper…");return;}
    if(!allowed()){halt(cloud?.reason||"Waiting for camera access from FloBama OS.");return;}
    if(worker){
      if((latest&&now()-latest.receivedAt>FRAME_TTL)||(!latest&&now()-startedAt>10000)){
        retryAt=now()+2500;halt("NDI signal interrupted; reconnecting…");
      }
      return;
    }
    if(now()<retryAt)return;
    const id=++serial,source=cloud.source;
    const handle={id,source,stop:()=>{}};
    worker=handle;startedAt=now();reason="Connecting to NDI camera…";
    try {
      const child=startNative({nativePath,source,fps,onFrame(data){
        if(worker!==handle||!allowed())return;
        const receivedAt=now();
        // Delayed frames must not be presented as live or used in a room scan.
        if(data.capturedAtMs>receivedAt+1000||receivedAt-data.capturedAtMs>FRAME_TTL)return;
        latest={id:++serial,receivedAt,...data};reason=manualScan()?"Live · room scan preview":"Live · read-only preview";
      },onExit(message){
        if(worker!==handle)return;
        worker=null;latest=null;retryAt=now()+2500;reason=message.slice(0,180);
      }});
      handle.stop=()=>child.stop();
    }catch{worker=null;retryAt=now()+2500;reason="Unable to start the NDI receiver.";}
  }
  async function checkLocalNow(){
    if(localBusy||!isWindowOpen()||!demand())return;
    localBusy=true;
    const g=generation;
    try{
      const result=await checkLocal();
      if(g===generation)local={...result,at:now()};
    }catch{if(g===generation)local={localReady:false,at:now(),localReason:"Ecamm status unavailable."};}
    finally{localBusy=false;reconcile();}
  }
  async function checkCloudNow(){
    if(cloudBusy||!isWindowOpen()||now()-lastCloudAttempt<(demand()?1800:5000))return;
    cloudBusy=true;lastCloudAttempt=now();
    const g=generation,desired=key(),manual=manualScan(),runId=manual?scan.runId:undefined,uuid=!manual&&freshLocal()?local.ecammUuid:undefined,passive=!scan;
    try{
      const result=await remoteRequest({operation:"monitor",passive,...(desired?{sourceKey:desired}:{}),...(uuid?{ecammUuid:uuid}:{}),...(manual?{scanMode:OPERATOR_SCAN_MODE,runId,revision:scan.revision}:{})});
      if(g!==generation)return;
      cameras=Array.isArray(result.cameras)?result.cameras.filter(c=>typeof c.key==="string"&&typeof c.title==="string"):[];
      if(!scan&&!calibrationKey&&selected&&cameras.length&&!cameras.some(c=>c.key===selected)){
        selected=null;requested=false;invalidate("Selected camera is no longer registered. Choose a camera again.");return;
      }
      if(!scan&&!calibrationKey&&!selected&&cameras.some(c=>c.key===result.sourceKey))selected=result.sourceKey;
      cloud={...result,allowed:result.allowed===true&&typeof result.source==="string"&&(passive||manual||Boolean(uuid)),at:now(),ecammUuid:uuid,passive,runId};
    }catch(error){if(g===generation)cloud={allowed:false,at:now(),reason:connectionError(error)};}
    finally{cloudBusy=false;reconcile();}
  }
  const freshFrame=()=>allowed()&&latest&&now()-latest.receivedAt<=FRAME_TTL?latest:null;
  function setScanZone(zone){scanZone=zone;scanZoneAt=now();}
  const displayedFrame=()=>{const f=freshFrame();if(!f||!scan)return f;
    if(!scanZone||f.capturedAtMs<scanZoneAt)return {...f,count:null,preview:{...f.preview,detections:[]}};
    return {...f,...cropLiveFrame(f,scanZone.left,scanZone.right,scanZone.screenMasks),screenMasks:scanZone.screenMasks??[]};
  };
  const state=()=>({cameras,selectedKey:key(),scanCamera:Boolean(scan),requested:demand(),fps,active:Boolean(worker&&allowed()),reason,
    count:displayedFrame()?.count??null,time:freshFrame()?.capturedAtMs??null,localReason:local?.localReason??"Checking local safety",helperReady:local?.helperReady??null,ecammReady:!!freshLocal(),ecammActive:!!local?.ecammActive});
  const frame=after=>{
    const value=displayedFrame();
    if(!value)return {active:Boolean(worker&&allowed()),frame:null,reason};
    if(value.id===after)return {active:true,unchanged:true};
    return {active:true,frame:value};
  };
  function canCount(source){return Boolean(worker&&worker.source===source&&freshFrame());}
  async function countZone(source,left,right,signal,masks=[]){
    const start=now(),samples=[];
    let lastCapture=start,lastId=null;
    while(now()-start<8000&&samples.length<3){
      signal?.throwIfAborted();
      if(!worker||worker.source!==source||!allowed())throw Error("Live camera authorization ended.");
      const f=freshFrame();
      // Only frames captured after this zone's guarded settling period count.
      if(f&&f.id!==lastId&&f.capturedAtMs>=start&&f.capturedAtMs-lastCapture>=250){
        const sample=cropLiveFrame(f,left,right,masks);
        if(sample){samples.push(sample);lastCapture=f.capturedAtMs;lastId=f.id;}
      }
      if(samples.length<3)await delay(60,undefined,{signal});
    }
    if(samples.length!==3)throw Error("Three fresh live detections were not available for this zone.");
    const median=samples.sort((a,b)=>a.count-b.count)[1];
    return {...median,sampleFramings:samples.map(f=>f.framing)};
  }
  async function withFallbackCount(task){
    // Only one Vision inference pipeline at a time if live frames are unavailable.
    fallbackHold=true;halt("Using dedicated zone capture…");
    try{return await task()}finally{fallbackHold=false;reconcile()}
  }
  return {setRequested,select,setRate,setScan,setScanZone,setCalibrationKey,reset,reconcile,checkLocalNow,checkCloudNow,state,frame,canCount,countZone,withFallbackCount,close(){requested=false;scan=null;scanPreview=false;invalidate("Live AI stopped.");}};
}
