// User-approved release updates use only the fixed production HTTPS origin.
// The manifest authenticates integrity over HTTPS; it is not a notarized signature.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile, readFile, rename, rm, chmod, lstat } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run=promisify(execFile);
const ORIGIN="https://flobama-os.vercel.app";
const BUNDLE="FloBama Occupancy.app";
const MAX=20*1024*1024;
const VERSION=/^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;
export function newerVersion(next,current){
  if(!VERSION.test(next)||!VERSION.test(current))return false;
  const a=next.split(".").map(Number),b=current.split(".").map(Number);
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];
  return false;
}
export function validateManifest(m){
  if(!m||!VERSION.test(m.version)||typeof m.sha256!=="string"||!/^[a-f0-9]{64}$/.test(m.sha256)||
     !Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>MAX)throw Error("Release manifest invalid.");
  return {version:m.version,sha256:m.sha256,bytes:m.bytes};
}
async function bounded(response,limit){
  if(!response.ok||!response.body)throw Error("Release download unavailable.");
  const claimed=Number(response.headers.get("content-length"));
  if(claimed>limit)throw Error("Release download too large.");
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error("Release download too large.");chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks,size);
}
function validateNames(names){
  const seen=new Set();
  for(const name of names){
    if(!name||name.startsWith("/")||name.includes("\\")||name.split("/").some(p=>p===".."||p==="." )||
       /[\x00-\x1f\x7f]/.test(name)||seen.has(name))throw Error("Unsafe archive filename.");
    seen.add(name);
    if(!name.startsWith(BUNDLE+"/")&&!name.startsWith("FloBama-Occupancy-Client/")&&name!=="Read Me.md"&&name!=="Open FloBama Occupancy.command")throw Error("Unexpected release archive contents.");
  }
  if(!seen.has(BUNDLE+"/Contents/MacOS/occupancy-launcher")||!seen.has(BUNDLE+"/Contents/Resources/client/VERSION"))throw Error("Missing app in release.");
}
export function createUpdater({configDir,current,fetcher=fetch,unzip="/usr/bin/unzip"}){
  let checked=null,busy=false,staged=false,stageVersion=null,message="";
  const state=()=>({current,available:checked&&newerVersion(checked.version,current)?checked.version:null,busy,staged,stageVersion,message});
  async function check(){
    if(busy||staged)throw Error("An update is already in progress.");
    busy=true;message="Checking production release…";
    try{
      const response=await fetcher(ORIGIN+"/downloads/occupancy-release.json",{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
      checked=validateManifest(JSON.parse((await bounded(response,4096)).toString("utf8")));
      message=newerVersion(checked.version,current)?`Version ${checked.version} is available.`:"You are on the latest version.";
      return state();
    }catch(error){checked=null;message="Could not check for updates. Check internet access and try again.";throw Error(message);}
    finally{busy=false;}
  }
  async function stage(version){
    if(busy||staged||!checked||version!==checked.version||!newerVersion(version,current))throw Error("Check for an available newer version first.");
    busy=true;message="Downloading and verifying the update…";
    const release=checked,updates=join(configDir,"updates");
    let temp;
    try{
      await mkdir(updates,{recursive:true,mode:0o700});temp=await mkdtemp(join(updates,"staging-"));
      const response=await fetcher(ORIGIN+"/downloads/FloBama-Occupancy-Client.zip?release="+version,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(60000)});
      const data=await bounded(response,release.bytes);
      if(data.length!==release.bytes||createHash("sha256").update(data).digest("hex")!==release.sha256)throw Error("Release checksum mismatch. No update was installed.");
      const archive=join(temp,"release.zip");
      await writeFile(archive,data,{mode:0o600});
      const names=(await run(unzip,["-Z1",archive],{maxBuffer:512*1024,timeout:10000})).stdout.trimEnd().split("\n");
      validateNames(names);
      const listing=(await run(unzip,["-Z","-l",archive],{maxBuffer:512*1024,timeout:10000})).stdout;
      if(/^l[\w-]{9}\s/m.test(listing))throw Error("Release contains unexpected symbolic links.");
      await run(unzip,["-q",archive,BUNDLE+"/*","-d",temp],{timeout:15000,maxBuffer:256*1024});
      const app=join(temp,BUNDLE),launcher=join(app,"Contents/MacOS/occupancy-launcher");
      if(!(await lstat(launcher)).isFile()||(await readFile(join(app,"Contents/Resources/client/VERSION"),"utf8")).trim()!==version)throw Error("Downloaded app version mismatch.");
      await chmod(launcher,0o755);
      await rm(archive);
      const destination=join(updates,version);
      // New version only, and files in this private folder are never used before verification.
      await rm(destination,{recursive:true,force:true});
      await rename(temp,destination);temp=null;
      const pending=join(configDir,"pending-update");
      await writeFile(pending+".tmp",version+"\n",{mode:0o600});
      await rename(pending+".tmp",pending);
      staged=true;stageVersion=version;message="Update verified. Restarting disarmed to install.";
      return state();
    }catch(error){message=/checksum|archive|version mismatch|symbolic/.test(error.message)?error.message:"Update could not be staged. Open Logs and retry.";console.error("[update] "+message);throw Error(message);}
    finally{if(temp)await rm(temp,{recursive:true,force:true});busy=false;}
  }
  return {state,check,stage};
}
