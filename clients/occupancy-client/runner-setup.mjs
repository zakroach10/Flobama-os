import { readFile, mkdir, writeFile, rename, lstat, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir, hostname } from "node:os";
import { createConnection } from "node:net";
import { randomBytes } from "node:crypto";
import { DESKTOP_ORIGIN } from "./desktop-session.mjs";
export const runnerConfigPath=join(homedir(),"Library","Application Support","FloBama Local Runner","local-runner.config.json");
const defaults={apiBase:DESKTOP_ORIGIN,token:"",deviceId:"",label:"FloBama Local Runner",obsHost:"127.0.0.1",obsPort:"4455",obsPassword:"",bindHost:"127.0.0.1",bindPort:4173,cacheRoot:"/Users/Shared/FloBamaOS/media",maxCacheBytes:40000000000,heartbeatMs:2000,menubarEnabled:true};
async function readConfig(path){
  try{
    const info=await lstat(path);
    if(!info.isFile()||info.size>65536)throw Error("Runner configuration is not a normal file.");
    const value=JSON.parse(await readFile(path,"utf8"));
    if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid Runner configuration.");
    return {...defaults,...value};
  }catch(e){if(e.code==="ENOENT")return {...defaults};throw e;}
}
export async function runnerPortInUse(port){
  if(!Number.isInteger(port)||port<1||port>65535)return false;
  return new Promise(resolve=>{const socket=createConnection({host:"127.0.0.1",port});let done=false;const finish=value=>{if(done)return;done=true;socket.destroy();resolve(value)};socket.setTimeout(1000);socket.once("connect",()=>finish(true));socket.once("error",()=>finish(false));socket.once("timeout",()=>finish(true));});
}
export async function readRunnerSetup(path=runnerConfigPath){
  const v=await readConfig(path);
  return {paired:Boolean(v.token&&v.deviceId),label:String(v.label).slice(0,100),obsHost:String(v.obsHost).slice(0,120),obsPort:String(v.obsPort),passwordSaved:Boolean(v.obsPassword),bindHost:v.bindHost,bindPort:v.bindPort};
}
export async function saveRunnerSetup(input,{path=runnerConfigPath,fetcher=fetch,authorized=()=>true}={}){
  const label=typeof input.label==="string"?input.label.trim():"";
  const obsHost=typeof input.obsHost==="string"?input.obsHost.trim():"";
  const obsPort=Number(input.obsPort);
  if(!label||label.length>100||!/^[A-Za-z0-9.:-]{1,120}$/.test(obsHost)||!Number.isInteger(obsPort)||obsPort<1||obsPort>65535)
    throw Error("Enter a valid runner name, OBS hostname/IP and port.");
  if(typeof input.obsPassword!=="string"||input.obsPassword.length>512||typeof input.code!=="string")throw Error("Invalid setup input.");
  const code=input.code.trim().toUpperCase().replace(/[ -]/g,"");
  if(code&&!/^[A-Z0-9]{8}$/.test(code))throw Error("Enter the eight-character display pairing code.");
  const previous=await readConfig(path);
  const next={...previous,label,obsHost,obsPort:String(obsPort),obsPassword:input.obsPassword||previous.obsPassword};
  if(code){
    // Pair the same LED runner device type as the existing runner's installer.
    if(!authorized())throw Error("Your desktop authorization changed.");
    const res=await fetcher(DESKTOP_ORIGIN+"/api/agent/v1/display-devices/pair",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({code,label,kind:"led_runner",hostname:hostname().slice(0,100),appVersion:"1.3.4"}),signal:AbortSignal.timeout(12000)});
    const body=await res.json().catch(()=>({}));
    if(!res.ok||typeof body.token!=="string"||!body.token||typeof body.deviceId!=="string"||!body.deviceId)throw Error("Pairing failed. Create a fresh LED Local Runner code in Screens → Display devices.");
    Object.assign(next,{apiBase:DESKTOP_ORIGIN,token:body.token,deviceId:body.deviceId});
  }else if(!previous.token||!previous.deviceId)throw Error("Create a Local Runner pairing code before saving first-time setup.");
  if(!authorized())throw Error("Your desktop authorization changed. Configuration was not saved.");
  // Do not change existing port/cache/credential values or stop a working show.
  await mkdir(dirname(path),{recursive:true,mode:0o700});
  const temp=path+"."+randomBytes(8).toString("hex")+".tmp";
  try{await writeFile(temp,JSON.stringify(next,null,2)+"\n",{mode:0o600,flag:"wx"});await rename(temp,path);}
  finally{await rm(temp,{force:true});}
  return readRunnerSetup(path);
}
