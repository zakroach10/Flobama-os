import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { readFile, access, constants } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
const runFile = promisify(execFile);
export const OPERATOR_SCAN_MODE="operator-pause";
export const MAX_SCAN_ZONES=6;
const MAX_ARM_MS = 8*60*60*1000;
export function localEcammIdle(state, now=Date.now()) {
  const elapsed=now-Date.parse(state?.lastSuccessAt);
  const label=String(state?.info?.buttonLabel||"").trim().toLowerCase();
  return state?.connected===true && !state.lastError && elapsed>=-1000 && elapsed<=4000 &&
    state.broadcast?.active===false && state.broadcast?.kind==="idle" &&
    /^(start (recording|record|streaming|stream|broadcast|broadcasting|live streaming)|go live|record)$/.test(label) &&
    !/resume/i.test(state.info?.pauseButtonLabel||"") && typeof state.uuid==="string" && state.uuid.length>0;
}

// Standalone passive NDI does not issue PTZ commands. This status is not
// used to grant movement for a locally armed operator-pause scan.
export function classifyEcamm(state,now=Date.now()){
  const elapsed=now-Date.parse(state?.lastSuccessAt);
  const fresh=state?.connected===true&&!state.lastError&&elapsed>=-1000&&elapsed<=4000;
  const labels=String(state?.info?.buttonLabel||"")+" "+String(state?.info?.pauseButtonLabel||"");
  const active=fresh&&(state.broadcast?.active===true||/\b(?:stop|end|pause|resume) (?:record(?:ing)?|stream(?:ing)?|broadcast(?:ing)?|live)\b/i.test(labels)||/\bresume\b/i.test(state?.info?.pauseButtonLabel||""));
  if(active)return {localReady:false,ecammActive:true,localReason:"Ecamm is recording or streaming. Standalone Live AI is paused."};
  if(localEcammIdle(state,now))return {localReady:true,ecammActive:false,ecammUuid:state.uuid,localReason:"Ecamm verified idle."};
  return {localReady:false,ecammActive:false,localReason:"Ecamm idle status is unverified. Open Ecamm and approve FloBama OS remote control."};
}
export async function localEcammStatus(config,{platform=process.platform,checkHelper=access,fetcher=fetch,now=Date.now}={}) {
  if(platform!=="darwin")return {helperReady:false,localReady:false,localReason:"Requires macOS."};
  try{await checkHelper(config.nativePath,constants.X_OK);}
  catch{return {helperReady:false,localReady:false,localReason:"NDI helper missing or not executable. Reopen the installer or check Connection & Logs."};}
  const port=Number(config.runnerPort??4173);
  if(!Number.isInteger(port)||port<1||port>65535)return {helperReady:true,localReady:false,localReason:"Invalid Local Runner port. Set it in Connection & Logs."};
  try{
    const res=await fetcher(`http://127.0.0.1:${port}/api/ecamm/status`,{signal:AbortSignal.timeout(700),redirect:"error"});
    if(!res.ok)return {helperReady:true,localReady:false,localReason:`Ecamm Local Runner returned HTTP ${res.status} on port ${port}. Update or reopen Local Runner.`};
    const state=(await res.json()).ecamm;
    return {helperReady:true,...classifyEcamm(state,now())};
  }catch{return {helperReady:true,localReady:false,localReason:`Ecamm Local Runner unreachable on port ${port}. Check the Runner if you need Ecamm connection status.`};}
}

export async function localInterlock(config, now = Date.now(), {platform=process.platform,readArm=readFile,checkHelper=access}={}) {
  if(platform!=="darwin")return {localReady:false,localReason:"Requires macOS."};
  let arm;
  try{arm=JSON.parse(await readArm(config.interlockPath,"utf8"));}
  catch{return {localReady:false,localReason:"Local PTZ scans are disabled. Enable Local Scans only after setup."};}
  const until=Date.parse(arm.armedUntil);
  if(arm?.scanMode!==OPERATOR_SCAN_MODE||arm.externalControllersIsolated!==true||!Number.isFinite(until)||until<=now||until-now>MAX_ARM_MS)
    return {localReady:false,localReason:"Local arming expired or external PTZ controllers not isolated."};
  try{await checkHelper(config.nativePath,constants.X_OK);}
  catch{return {localReady:false,localReason:"NDI helper missing or not executable. Check Connection & Logs."};}
  return {localReady:true,scanMode:OPERATOR_SCAN_MODE};
}

// Only fixed diagnostic strings are exposed to the UI/logs; never include tokens,
// raw responses, or request headers. Slow disarmed polls are not hardware permits.
const API_ERRORS={
  "Occupancy client token required.":"Client token missing or malformed. Copy a fresh Occupancy token from FloBama OS.",
  "Invalid occupancy client credential.":"Client token expired or invalid. Generate a new Occupancy token and reconnect.",
  "Occupancy migration or database unavailable.":"Occupancy migration or database unavailable. Contact the FloBama OS administrator.",
  "Occupancy settings unavailable.":"Occupancy settings are missing or unavailable for this venue.",
  "Service unavailable.":"FloBama OS server configuration is unavailable.",
  "Invalid occupancy client payload.":"Client and server versions are incompatible. Download the latest client.",
  "Could not update status.":"FloBama OS could not write the client heartbeat.",
};
export function connectionError(error){
  return error instanceof OccupancyConnectionError?error.message:"Local client operation failed. Open Logs for details.";
}
class OccupancyConnectionError extends Error {}
export function createApi(config,{fetcher=fetch}={}) {
  return async (payload) => {
    const relaxed=payload.operation==="poll"&&payload.localReady===false||payload.operation==="monitor"&&payload.passive===true;
    const timeout=relaxed?12000:2500;
    let res;
    try{
      res=await fetcher(new URL("/api/agent/v1/occupancy",config.apiBase),{
        method:"POST",redirect:"manual",headers:{"content-type":"application/json",authorization:`Bearer ${config.token}`},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(timeout),
      });
    }catch(error){
      const code=error?.cause?.code;
      let message="Could not reach FloBama OS. Check internet access and the HTTPS address.";
      if(error?.name==="TimeoutError"||code==="UND_ERR_CONNECT_TIMEOUT")message="FloBama OS connection timed out. Check internet access; retrying.";
      else if(["ENOTFOUND","EAI_AGAIN"].includes(code))message="FloBama OS address could not be resolved. Check the URL and DNS.";
      else if(typeof code==="string"&&/CERT|TLS|SSL/.test(code))message="HTTPS certificate verification failed. Check the Mac clock and network.";
      throw new OccupancyConnectionError(message);
    }
    if(res.status>=300&&res.status<400)throw new OccupancyConnectionError("FloBama OS redirected the request. Use the direct HTTPS site address.");
    if(!res.ok){
      const detail=await res.json().catch(()=>null);
      const fixed=Object.hasOwn(API_ERRORS,detail?.error)?API_ERRORS[detail.error]:null;
      const fallback=res.status===401||res.status===403?"Check or regenerate the dedicated Occupancy client token.":res.status===404?"Check the FloBama OS website address and app version.":res.status===429?"Server busy; retry shortly.":"Check FloBama OS availability and settings.";
      throw new OccupancyConnectionError(`HTTP ${res.status}: ${fixed||fallback}`);
    }
    let data;
    try{data=await res.json();}catch{throw new OccupancyConnectionError("FloBama OS returned an unreadable response. Check the website address.");}
    if(!data||typeof data!=="object"||Array.isArray(data))throw new OccupancyConnectionError("FloBama OS returned an unexpected response.");
    return data;
  };
}

export function nativeCommand(config) {
  return async (args,signal,beforeMove) => {
    if(!["recall","store","nudge"].includes(args[0])) {
      const {stdout}=await runFile(config.nativePath,args,{timeout:12000,signal,maxBuffer:2*1024*1024,killSignal:"SIGKILL"});
      return JSON.parse(stdout);
    }
    // Native process first discovers the exact source and confirms PTZ capability.
    // It cannot send movement until JS obtains a new permit and writes GO.
    return new Promise((resolve,reject)=>{
      if(typeof beforeMove!=="function") return reject(Error("No pre-movement authorization callback"));
      const child=spawn(config.nativePath,args,{signal,killSignal:"SIGKILL",stdio:["pipe","pipe","pipe"]});
      let stdout="",stderr="",authorized=false,settled=false,permissionError=null;
      const timeout=setTimeout(()=>child.kill("SIGKILL"),12000);
      const complete=(error,value)=>{if(settled)return;settled=true;clearTimeout(timeout);error?reject(error):resolve(value);};
      child.stdin.on("error",()=>{});
      child.stdout.on("data",chunk=>{
        stdout+=chunk.toString();
        if(stdout.length>4096){child.kill("SIGKILL");return;}
        if(!authorized && stdout.includes("READY\n")) {
          authorized=true;
          Promise.resolve().then(beforeMove).then(()=>{
            signal?.throwIfAborted();
            if(!settled && child.exitCode===null) child.stdin.end("GO\n");
          }).catch(error=>{permissionError=error;child.kill("SIGKILL");});
        }
      });
      child.stderr.on("data",chunk=>{stderr=(stderr+chunk.toString()).slice(-512);});
      child.on("error",error=>complete(error));
      child.on("close",code=>{
        if(code!==0||!authorized)return complete(permissionError||Error(stderr.trim()||"Native PTZ operation failed"));
        try {complete(null,JSON.parse(stdout.split("\n").filter(l=>l&&l!=="READY").at(-1)));} catch(error){complete(error);}
      });
    });
  };
}

// This is a snapshot estimate, not a rolling count of people entering the venue.
export function sweepSubtotal(frames, state) {
  if(state==="idle"||(!frames.length&&state!=="scanning"))return null;
  return frames.reduce((sum,frame)=>sum+frame.count,0);
}

export function validScreenMasks(masks) {
  return masks===undefined || Array.isArray(masks)&&masks.length<=8&&masks.every(m=>m&&
    [m.left,m.top,m.right,m.bottom].every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&m.left<m.right&&m.top<m.bottom);
}
export const maskedPoint=(point,masks=[])=>masks.some(m=>point.x>=m.left&&point.x<=m.right&&point.y>=m.top&&point.y<=m.bottom);

export function usableFraming(values) {
  if(!Array.isArray(values)||values.length!==96||!values.every(x=>Number.isInteger(x)&&x>=0&&x<=255))return false;
  const ordered=[...values].sort((a,b)=>a-b);
  return ordered[81]>=32&&ordered[81]-ordered[14]>=16;
}

export function framingMatches(reference,candidate) {
  if(!usableFraming(reference)||!usableFraming(candidate))return false;
  const normalize=values=>{
    const ordered=[...values].sort((a,b)=>a-b),spread=ordered[81]-ordered[14];
    return values.map(v=>Math.max(-1,Math.min(2,(v-ordered[14])/spread)));
  };
  const a=normalize(reference),b=normalize(candidate);
  const deltas=a.map((v,i)=>Math.abs(v-b[i])).sort((x,y)=>x-y);
  // Moving patrons and screens may change a minority of tiles. Require
  // agreement on most of the geometry rather than exact pixel equality.
  return deltas[47]<=.24&&deltas[71]<=.48&&
    deltas.slice(0,77).reduce((sum,v)=>sum+v,0)/77<=.25;
}

export function checkedFraming(samples,reference,median) {
  return Array.isArray(samples)&&samples.length===3&&framingMatches(reference,median)&&
    samples.every(f=>framingMatches(reference,f));
}

export function savedSweepReferences(record,run) {
  if(!record||record.sourceKey!==run?.sourceKey||record.target!==run?.source||
    !Array.isArray(run.zones)||!Array.isArray(record.views)||record.returnPreset!==run.returnPreset||
    record.views.length!==run.zones.length)return null;
  const map=new Map();
  for(const [i,zone] of run.zones.entries()){
    const view=record.views[i];
    if(view?.preset!==zone?.preset||view?.label!==zone?.label||!usableFraming(view.framing))return null;
    map.set(view.preset,view.framing);
  }
  return map.has(run.returnPreset)?map:null;
}

export async function performScan(run, { api, interlock, native, wait = delay, guardIntervalMs=400, signal, onProgress=()=>{}, references }) {
  const flags = () => ({runId:run.id,revision:run.revision});
  const check = async () => {
    signal?.throwIfAborted();
    const local = await interlock();
    if (!local.localReady) throw new Error(local.localReason || "Local interlock closed");
    const response = await api({operation:"guard",...flags(),...local});
    if (!response.allowed) throw new Error(response.reason || "Scan authorization denied");
    signal?.throwIfAborted();
  };
  // Every hardware operation is guarded before and while it runs. On takeover we do
  // not send a stop or return-preset command that might fight the operator.
  const guarded = async (operation) => {
    await check();
    const abort = new AbortController();
    const externalAbort = () => abort.abort(signal?.reason || new Error("Client shutting down"));
    signal?.addEventListener("abort",externalAbort,{once:true});
    if(signal?.aborted) externalAbort();
    const task = Promise.resolve().then(() => operation(abort.signal));
    const result = task.then(value => ({done:true,value}),error => ({done:true,error}));
    try {
      for (;;) {
        const next = await Promise.race([result,wait(guardIntervalMs).then(() => ({done:false}))]);
        if (next.done) {
          if ("error" in next) throw next.error;
          await check();
          return next.value;
        }
        await check();
      }
    } catch (error) {
      abort.abort(error);
      await result;
      throw error;
    } finally { signal?.removeEventListener("abort",externalAbort); }
  };
  const counts=[];
  try {
    if (!Array.isArray(run.zones)||run.zones.length<1||run.zones.length>MAX_SCAN_ZONES||!run.source||
      !Number.isInteger(run.returnPreset)||run.returnPreset<0||run.returnPreset>99||
      new Set(run.zones.map(zone=>zone?.preset)).size!==run.zones.length||
      !run.zones.every(zone=>zone&&typeof zone.label==="string"&&zone.label.trim()&&Number.isInteger(zone.preset)&&zone.preset>=0&&zone.preset<=99&&Number.isFinite(zone.left)&&Number.isFinite(zone.right)&&zone.left>=0&&zone.right<=1&&zone.left<zone.right&&validScreenMasks(zone.screenMasks)))
      throw new Error("Invalid room-sweep plan");
    if(references!==undefined&&(!references||!run.zones.every(z=>references.has(z.preset))||!references.has(run.returnPreset)))
      throw Error("Re-verify every view and save the sweep in Camera Setup on this Mac.");
    async function verifiedCapture(args,sig,preset,label){
      for(let attempt=0;attempt<(references?2:1);attempt++){
        sig.throwIfAborted();
        const result=await native(args,sig);
        if(!references||checkedFraming(result.sampleFramings,references.get(preset),result.framing))return result;
        // A large move or refocus may take longer than the initial dwell.
        // Wait for another capture, without issuing another PTZ command.
        if(attempt===0)await wait(1000,undefined,{signal:sig});
      }
      throw Error(label+" did not match the verified view. Sweep not saved; review Camera Setup.");
    }
    for (const zone of run.zones) {
      onProgress({type:"moving",label:zone.label});
      await guarded(async sig => {
        const result = await native(["recall",run.source,String(zone.preset)],sig,check);
        if(result.ok!==true) throw new Error("Camera preset rejected");
      });
      await guarded(sig => wait(3000,undefined,{signal:sig}));
      onProgress({type:"analyzing",label:zone.label,zone});
      const result = await guarded(sig=>verifiedCapture(["count",run.source,String(zone.left),String(zone.right),...(zone.screenMasks??[]).flatMap(m=>[m.left,m.top,m.right,m.bottom].map(String))],sig,zone.preset,zone.label));
      if (!Number.isInteger(result.count)||result.count<0||result.count>600) throw new Error("Invalid person count");
      counts.push({label:zone.label,count:result.count});
      // Preview data is delivered to the local UI only. It never enters the API payload.
      onProgress({type:"frame",label:zone.label,count:result.count,preview:validPreview(result.preview,result.count),left:zone.left,right:zone.right,screenMasks:zone.screenMasks??[]});
    }
    onProgress({type:"returning"});
    await guarded(async sig => {
      const result = await native(["recall",run.source,String(run.returnPreset)],sig,check);
      if(result.ok!==true) throw new Error("Return preset rejected");
    });
    await guarded(sig=>wait(3000,undefined,{signal:sig}));
    if(references)await guarded(sig=>verifiedCapture(["count",run.source,"0","1"],sig,run.returnPreset,"Return position"));
    signal?.throwIfAborted();
    const finished=await api({operation:"finish",...flags(),counts});
    if(finished.saved!==true) throw new Error("Server did not accept completed scan");
    return {ok:true,counts};
  } catch(error) {
    // Never publish a partial count; no camera movement after abort/unknown safety.
    const reason=error instanceof Error ? error.message : "Scan interrupted";
    await api({operation:"finish",...flags(),error:reason.slice(0,180)}).catch(()=>{});
    return {ok:false,reason};
  }
}

// Limit the image and overlay to data from the local native helper. A missing or
// malformed preview must not turn a valid count into a fabricated annotated image.
export function validPreview(preview,count) {
  if(!preview || typeof preview.jpeg!=="string" || preview.jpeg.length>1400000 ||
     !/^[A-Za-z0-9+/]+={0,2}$/.test(preview.jpeg) ||
     !Number.isInteger(preview.width)||!Number.isInteger(preview.height)||
     preview.width<1||preview.height<1||preview.width>1280||preview.height>1280||
     !Array.isArray(preview.detections)||preview.detections.length>2000) return null;
  const detections=preview.detections.filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&
    p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1&&typeof p.counted==="boolean");
  if(detections.length!==preview.detections.length || detections.filter(p=>p.counted).length!==count) return null;
  return {jpeg:preview.jpeg,width:preview.width,height:preview.height,detections:detections.map(p=>({x:p.x,y:p.y,counted:p.counted}))};
}

// NDI cannot enumerate what a camera has stored. An operator must designate
// an unused range; never consume slots already assigned in the scan plan.
export function nextTeachingSlot(pool,protectedSlots,drafts) {
  if(!pool||!Number.isInteger(pool.first)||!Number.isInteger(pool.count)||
    pool.first<0||pool.count<1||pool.count>6||pool.first+pool.count>100)return null;
  if(!Array.isArray(protectedSlots)||!protectedSlots.every(v=>Number.isInteger(v)&&v>=0&&v<=99)||
    !Array.isArray(drafts)||drafts.length>=6)return null;
  const available=Array.from({length:pool.count},(_,i)=>pool.first+i);
  if(available.some(slot=>protectedSlots.includes(slot)))return null;
  return available.find(slot=>!drafts.some(zone=>zone.preset===slot))??null;
}

export function cleanTaughtZones(value) {
  if(!Array.isArray(value))return [];
  const zones=[];
  for(const z of value){
    if(zones.length===6)break;
    if(!z||!Number.isInteger(z.preset)||z.preset<0||z.preset>99||
      typeof z.label!=="string"||!z.label.trim()||z.label.length>40||zones.some(p=>p.preset===z.preset))continue;
    zones.push({preset:z.preset,label:z.label.trim()});
  }
  return zones;
}

// A camera cannot list its preset occupancy. Only allocate from a bank its
// operator explicitly verified as unused, and never silently recycle a slot.
export function nextManagedTeachingSlot(bank,protectedSlots,drafts) {
  if(!bank||!Number.isInteger(bank.first)||!Number.isInteger(bank.count)||
    bank.first<0||bank.count<1||bank.count>24||bank.first+bank.count>100||
    !Array.isArray(bank.used)||!bank.used.every(x=>Number.isInteger(x)&&x>=0&&x<=99)||
    !Array.isArray(protectedSlots)||!protectedSlots.every(x=>Number.isInteger(x)&&x>=0&&x<=99)||
    !Array.isArray(drafts)||drafts.length>=MAX_SCAN_ZONES)return null;
  const blocked=new Set([...protectedSlots,...bank.used,...drafts.map(z=>z.preset)]);
  return Array.from({length:bank.count},(_,i)=>bank.first+i).find(x=>!blocked.has(x))??null;
}
