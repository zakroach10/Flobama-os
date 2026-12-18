import { readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { localInterlock, createApi, nativeCommand, performScan } from "./lib.mjs";
import { startLocalUi } from "./local-ui.mjs";

const here=dirname(fileURLToPath(import.meta.url));
const configFile=resolve(process.argv[2] || `${homedir()}/Library/Application Support/FloBamaOccupancy/config.json`);
const configDir=dirname(configFile);
const raw=JSON.parse(await readFile(configFile,"utf8"));
const config={
  apiBase:String(raw.apiBase),token:String(raw.token),runnerPort:Number(raw.runnerPort??4173),nativePath:resolve(raw.nativePath||`${here}/native/occupancy-native`),
  interlockPath:resolve(raw.interlockPath||`${configDir}/armed.json`),
};
const url=new URL(config.apiBase);
if(url.protocol!=="https:" && !(url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname))) throw new Error("Use an HTTPS FloBama OS URL.");
if(!/^[A-Za-z0-9_-]{43}$/.test(config.token)) throw new Error("Set the independent occupancy client token from FloBama OS.");
let requestApi=createApi(config);
const shutdown=new AbortController();
let activeController=null,manualQueued=false,uiSeenAt=0,serial=0,armedUntil=null;
let frames=[],total=null,completedAt=null,scanning=false,connected=false,ready=false;
let status="Connecting…",reason="Local scans are disabled.",previewState="";
await mkdir(configDir,{recursive:true,mode:0o700});
// Every restart is disarmed. Never silently inherit earlier permission to move a camera.
await rm(config.interlockPath,{force:true});
const local=async()=>{
  if(Date.now()-uiSeenAt>10000)return {localReady:false,localReason:"Open the local Occupancy app to authorize scanning."};
  return localInterlock(config);
};
const disarm=async(message="Local scans disabled.")=>{
  manualQueued=false;
  armedUntil=null;
  ready=false;
  activeController?.abort(new Error(message));
  await rm(config.interlockPath,{force:true});
  reason=message;
  return {ok:true,message};
};
let lastPoll=0;
const api=async payload=>{const result=await requestApi(payload);lastPoll=Date.now();connected=true;return result};
const state=()=>({
  connected:connected&&Date.now()-lastPoll<10000,scanning,ready:ready&&Date.now()-uiSeenAt<=10000,
  armed:Boolean(armedUntil&&Date.parse(armedUntil)>Date.now()),armedUntil,total,completedAt,status,reason,previewState,
  frames:frames.map(({preview,...frame})=>({...frame,hasImage:Boolean(preview),detections:preview?.detections??[]})),
});
const ui=await startLocalUi({
  configDir,state,onSeen:()=>{uiSeenAt=Date.now()},
  frameById:id=>frames.find(f=>f.id===id)?.preview,
  async onControl(input){
    if(!input||typeof input!=="object")return {ok:false,message:"Invalid operation."};
    if(input.action==="disarm")return disarm();
    if(input.action==="arm"){
      if(process.platform!=="darwin"||Date.now()-uiSeenAt>10000||scanning||
         input.confirmation!=="ISOLATED"||!Number.isInteger(input.hours)||input.hours<1||input.hours>8)
        return {ok:false,message:"Confirm external controller isolation on this Mac and select 1–8 hours."};
      const expires=new Date(Date.now()+input.hours*3600000).toISOString();
      const temp=config.interlockPath+".tmp";
      await writeFile(temp,JSON.stringify({externalControllersIsolated:true,armedUntil:expires}),{mode:0o600});
      await rename(temp,config.interlockPath);
      armedUntil=expires;
      reason="Armed locally; waiting for Ecamm and server authorization.";
      return {ok:true,message:reason};
    }
    if(input.action==="reconnect"){
      if(scanning)return {ok:false,message:"Disable local scans before reconnecting."};
      let next;
      try{
        const address=new URL(input.apiBase);
        if(address.protocol!=="https:"||address.username||address.password||address.pathname!=="/"||
           !/^[A-Za-z0-9_-]{43}$/.test(input.token))throw Error();
        next={...config,apiBase:address.origin,token:input.token};
      }catch{return {ok:false,message:"Enter the HTTPS FloBama OS address and a valid client token."};}
      await disarm("Local scans disabled during reconnection.");
      try{
        const nextApi=createApi(next);
        await nextApi({operation:"poll",localReady:false,localReason:"Desktop token reconnection."});
        const temporary=configFile+".tmp";
        await writeFile(temporary,JSON.stringify({...raw,apiBase:next.apiBase,token:next.token,nativePath:next.nativePath,interlockPath:next.interlockPath},null,2),{mode:0o600});
        await rename(temporary,configFile);
        Object.assign(config,next);requestApi=nextApi;
        return {ok:true,message:"Reconnected. Scans remain disabled locally."};
      }catch{return {ok:false,message:"FloBama OS rejected the connection. Check the URL and generate a new token if necessary."};}
    }
    if(input.action==="scan"){
      if(scanning||manualQueued||!(await local()).localReady||!ready)
        return {ok:false,message:"Scan blocked: enable local scans, verify Ecamm, and check FloBama OS settings."};
      manualQueued=true;
      return {ok:true,message:"Manual scan requested. The server must authorize the camera movement."};
    }
    return {ok:false,message:"Unknown action."};
  }
});
for(const sig of ["SIGTERM","SIGINT"])process.on(sig,()=>{
  shutdown.abort(new Error("Client stopped"));
  activeController?.abort(new Error("Client stopped"));
});
try{
  while(!shutdown.signal.aborted){
    try{
      if(armedUntil&&(Date.parse(armedUntil)<=Date.now()||Date.now()-uiSeenAt>10000))
        await disarm("Local arming expired or the app window was closed.");
      const safety=await local();
      const manual=manualQueued;
      manualQueued=false;
      const response=await api({operation:"poll",...safety,...(manual?{manual:true}:{})});
      connected=true;lastPoll=Date.now();
      ready=safety.localReady&&!response.reason;
      reason=response.reason||safety.localReason||"";
      status=ready?"Ready to scan":"Paused";
      if(response.run){
        scanning=true;ready=false;frames=[];previewState="";reason="";status="Starting scan";
        activeController=new AbortController();
        const stop=()=>activeController?.abort(shutdown.signal.reason);
        shutdown.signal.addEventListener("abort",stop,{once:true});
        if(shutdown.signal.aborted)stop();
        const result=await performScan(response.run,{api,interlock:local,native:nativeCommand(config),signal:activeController.signal,
          onProgress(event){
            if(event.type==="moving")status="Moving to "+event.label;
            else if(event.type==="analyzing")status="Analyzing "+event.label;
            else if(event.type==="frame"){
              frames.push({id:++serial,label:event.label,count:event.count,preview:event.preview,left:event.left,right:event.right,time:new Date().toISOString()});
              status=event.label+" counted";
            }else if(event.type==="returning")status="Returning camera to safe preset";
          }
        });
        shutdown.signal.removeEventListener("abort",stop);
        activeController=null;scanning=false;
        if(result.ok){
          total=result.counts.reduce((sum,c)=>sum+c.count,0);completedAt=new Date().toISOString();status="Scan complete";
          previewState="Completed scan · confirmed by FloBama OS.";
        }else{
          status="Scan canceled";reason=result.reason;previewState="Interrupted scan · displayed frames are partial and were not saved as a total.";
        }
      }
    }catch(error){
      connected=false;ready=false;status="Connection unavailable";
      reason=String(error?.message||"Client unavailable").slice(0,180);
    }
    if(!shutdown.signal.aborted)await delay(1800,undefined,{signal:shutdown.signal}).catch(()=>{});
  }
}finally{
  await disarm("Client stopped.");
  await ui.close();
}
