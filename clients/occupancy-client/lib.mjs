import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { readFile, access, constants } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
const runFile = promisify(execFile);
const MAX_ARM_MS = 8*60*60*1000;
export function localEcammIdle(state, now=Date.now()) {
  const elapsed=now-Date.parse(state?.lastSuccessAt);
  const label=String(state?.info?.buttonLabel||"").trim().toLowerCase();
  return state?.connected===true && !state.lastError && elapsed>=-1000 && elapsed<=4000 &&
    state.broadcast?.active===false && state.broadcast?.kind==="idle" &&
    /^(start (recording|record|streaming|stream|broadcast|broadcasting|live streaming)|go live|record)$/.test(label) &&
    !/resume/i.test(state.info?.pauseButtonLabel||"") && typeof state.uuid==="string" && state.uuid.length>0;
}

export async function localInterlock(config, now = Date.now()) {
  if (process.platform !== "darwin") return { localReady:false, localReason:"Requires macOS." };
  try {
    await access(config.nativePath, constants.X_OK);
    const arm = JSON.parse(await readFile(config.interlockPath,"utf8"));
    const until = Date.parse(arm.armedUntil);
    if (arm.externalControllersIsolated !== true || !Number.isFinite(until) || until <= now || until-now > MAX_ARM_MS)
      return { localReady:false,localReason:"Local arming expired or external PTZ controllers not isolated." };
    // Inspect the existing Local Runner on loopback in addition to the cloud heartbeat.
    // Never send its full diagnostic payload or credentials upstream.
    const port=Number(config.runnerPort??4173);
    if(!Number.isInteger(port)||port<1||port>65535) throw Error("Invalid Local Runner port");
    const res=await fetch(`http://127.0.0.1:${port}/api/ecamm/status`,{signal:AbortSignal.timeout(700),redirect:"error"});
    const state=res.ok?(await res.json()).ecamm:null;
    if(!localEcammIdle(state)) return {localReady:false,localReason:"Local Ecamm status is active, stale, or unverified."};
    return {localReady:true,ecammUuid:state.uuid};
  } catch { return { localReady:false,localReason:"Native helper, local arming file, or Ecamm Local Runner unavailable." }; }
}

export function createApi(config) {
  return async (payload) => {
    const res = await fetch(new URL("/api/agent/v1/occupancy",config.apiBase), {
      method:"POST",redirect:"error",headers:{"content-type":"application/json",authorization:`Bearer ${config.token}`},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(2500),
    });
    if (!res.ok) throw new Error(`Occupancy service returned ${res.status}`);
    return res.json();
  };
}

export function nativeCommand(config) {
  return async (args,signal,beforeMove) => {
    if(args[0]!=="recall") {
      const {stdout}=await runFile(config.nativePath,args,{timeout:12000,signal,maxBuffer:4096,killSignal:"SIGKILL"});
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
        if(code!==0||!authorized)return complete(permissionError||Error(stderr.trim()||"Native PTZ recall failed"));
        try {complete(null,JSON.parse(stdout.split("\n").filter(l=>l&&l!=="READY").at(-1)));} catch(error){complete(error);}
      });
    });
  };
}

export async function performScan(run, { api, interlock, native, wait = delay, guardIntervalMs=400, signal }) {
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
    if (!Array.isArray(run.zones)||run.zones.length<2||run.zones.length>3||!run.source||
      !Number.isInteger(run.returnPreset)) throw new Error("Invalid wide-shot plan");
    for (const zone of run.zones) {
      if (!Number.isInteger(zone.preset) || !(zone.left>=0&&zone.right<=1&&zone.left<zone.right)) throw new Error("Invalid zone");
      await guarded(async sig => {
        const result = await native(["recall",run.source,String(zone.preset)],sig,check);
        if(result.ok!==true) throw new Error("Camera preset rejected");
      });
      await guarded(sig => wait(3000,undefined,{signal:sig}));
      const result = await guarded(sig=>native(["count",run.source,String(zone.left),String(zone.right)],sig));
      if (!Number.isInteger(result.count)||result.count<0||result.count>600) throw new Error("Invalid person count");
      counts.push({label:zone.label,count:result.count});
    }
    await guarded(async sig => {
      const result = await native(["recall",run.source,String(run.returnPreset)],sig,check);
      if(result.ok!==true) throw new Error("Return preset rejected");
    });
    await guarded(sig=>wait(3000,undefined,{signal:sig}));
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
