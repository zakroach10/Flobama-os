import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { access, readFile, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const semver=/^\d+\.\d+\.\d+$/;
const safeSource=s=>typeof s==="string"&&s.length>0&&s.length<=200&&!/[\x00-\x1f\x7f]/.test(s);
const run=promisify(execFile);
const readJson=async path=>JSON.parse(await readFile(path,"utf8"));
const exists=path=>access(path).then(()=>true,()=>false);

/** Match only the exact current user's staged Room View launchers and worker.
 * Do not inspect process environments, read credentials into the UI, match by
 * loose substring, or stop a process the user didn't ask us to replace. */
export function roomWorkerProcesses(output,{uid,node,configPath,bundles}){
  const parents=[], children=[];
  for(const line of output.split("\n")){
    const m=line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);
    if(!m||Number(m[3])!==uid||Number(m[1])<2)continue;
    const [pid,ppid]=m.slice(1,3).map(Number),command=m[4];
    if(command.startsWith(node+" "+bundles+"/")&&command.endsWith("/index.mjs "+configPath)){
      const version=command.slice((node+" "+bundles+"/").length,-("/index.mjs "+configPath).length);
      if(semver.test(version))children.push({pid,ppid,version,command});
    }
    if(command.startsWith("/bin/bash "+bundles+"/")){
      const match=command.slice(("/bin/bash "+bundles+"/").length).match(/^(\d+\.\d+\.\d+)\/room-setup\/Start-Room-View\.command(?: --start-settings)?$/);
      if(match)parents.push({pid,ppid,version:match[1],command});
    }
  }
  return {parents,children};
}

export function roomWorkerSettings({configDir,current,home=homedir(),shell=run,start=spawn,kill=process.kill,wait=sleep,now=Date.now}){
  const support=join(home,"Library","Application Support","FloBama Mac Camera");
  const bundles=join(configDir,"room-worker-bundles");
  const configPath=join(support,"room-view-pilot.config.json");
  const paired=async()=>{
    try{
      const c=await readJson(configPath);
      return c.apiBase==="https://admin.flobamadowntown.com"&&typeof c.token==="string"&&c.token.length>0;
    }catch{return false;}
  };
  const launcher=join(bundles,current,"room-setup","Start-Room-View.command");
  const preferences=join(configDir,"room-view-worker-settings.json");
  const lock=join(support,"room-view-running");
  let busy=false;
  async function inventory(){
    const node=(await readFile(join(configDir,"node-path"),"utf8")).trim();
    if(!node.startsWith("/")||!await exists(node))throw Error("Node setup is incomplete.");
    const {stdout}=await shell("/bin/ps",["-ww","-axo","pid=,ppid=,uid=,command="],{timeout:3000,maxBuffer:4*1024*1024});
    return roomWorkerProcesses(stdout,{uid:process.getuid(),node,configPath,bundles});
  }
  async function status(){
    const [saved,health,procs,hasPairing,bundleReady]=await Promise.all([
      readJson(preferences).catch(()=>null),readJson(join(support,"status.json")).catch(()=>null),
      inventory().catch(()=>null), paired(), semver.test(current)&&exists(launcher),
    ]);
    const present=procs?.children.length===1?procs.children[0]:null;
    const updatedAt=Date.parse(health?.updatedAt);
    const recent=Number.isFinite(updatedAt)&&updatedAt<=now()+1000&&now()-updatedAt<15000;
    const names=hasPairing&&recent&&Array.isArray(health?.ndiSources)?
      [...new Set(health.ndiSources.map(s=>s?.name).filter(safeSource))].slice(0,20):[];
    return {busy,paired:hasPairing,bundleReady:Boolean(bundleReady),installed:current,
      running:present?.version??null,unknown:!procs||(procs.children.length>1||procs.parents.length>1),
      online:Boolean(recent&&health?.syncOk&&present&&(present.version!==current||(health.processId===present.pid&&health.roomReady===true))),
      source:safeSource(saved?.source)?saved.source:null,names};
  }
  async function replace({source,authorized}){
    if(busy)return {ok:false,message:"A Room View update is already running."};
    busy=true;
    try{
      const before=await status();
      if(!authorized()||!before.paired||!before.bundleReady)return {ok:false,message:"This Mac needs an existing Room View booth pairing and the installed update."};
      if(!safeSource(source)||!(before.names.includes(source)||source===before.source))
        return {ok:false,message:"Select an NDI feed discovered on this booth Mac."};
      if(before.unknown)return {ok:false,message:"Could not verify a single Room View worker; no process was changed."};
      const prior=await inventory();
      if(prior.children.length>1||prior.parents.length>1)return {ok:false,message:"More than one worker was found. Nothing was restarted."};
      if(!prior.children.length&&await exists(lock))return {ok:false,message:"Another Room View setup may be active. Close it before trying again."};
      if(prior.children[0]?.version===current&&!await exists(join(bundles,current,"room-native-settings")))
        return {ok:false,message:"This version is already running. Its dependencies cannot be replaced while it is active."};
      try{
        if(prior.children[0]?.version!==current)
          await shell("/bin/bash",[launcher,"--prepare-settings"],{timeout:90000,maxBuffer:128*1024});
      }catch{return {ok:false,message:"Could not prepare the Room View worker. Check the NDI SDK, Apple Command Line Tools, and network. The old worker was left running."};}
      if(!authorized())return {ok:false,message:"Your authorization changed. The old worker was left running."};
      const verified=await inventory();
      const old=prior.children[0], existing=verified.children[0];
      const same=(a,b)=>a?.pid===b?.pid&&a?.ppid===b?.ppid&&a?.command===b?.command;
      if(verified.children.length!==prior.children.length||verified.parents.length!==prior.parents.length||!same(old,existing)||!same(prior.parents[0],verified.parents[0]))
        return {ok:false,message:"The running worker changed during setup. No process was stopped."};
      if(old){
        // Stop only the verified child; its versioned launcher cleans its lock.
        kill(old.pid,"SIGTERM");
        for(let i=0;i<25&&(await exists(lock)||(await inventory()).children.some(c=>c.pid===old.pid));i++)await wait(200);
      }
      if(await exists(lock)||(await inventory()).children.length)
        return {ok:false,message:"The prior Room View worker has not stopped. No second worker was started."};
      if(!authorized())return {ok:false,message:"Authorization changed. Start Room View again after signing in."};
      const tmp=preferences+"."+process.pid;
      await writeFile(tmp,JSON.stringify({source}),{mode:0o600});
      await rename(tmp,preferences);
      const child=start("/bin/bash",[launcher,"--start-settings"],{detached:true,stdio:["pipe","ignore","ignore"]});
      let failed=false;
      child.once("error",()=>{failed=true;});
      child.once("exit",()=>{failed=true;});
      child.stdin.on("error",()=>{failed=true;});
      child.stdin.end(source+"\n");
      child.unref();
      for(let i=0;i<25&&!failed;i++){
        await wait(900);
        const checked=await status();
        if(checked.running===current&&checked.online)return {ok:true,message:"Room View "+current+" is online. Ecamm and the LED wall were left alone."};
      }
      return {ok:false,message:"The updated worker did not confirm a connection. Check the NDI feed and retry here; the LED wall and Ecamm were not restarted."};
    }catch{return {ok:false,message:"Could not safely update the Room View worker."};}
    finally{busy=false;}
  }
  return {status,replace,isBusy:()=>busy};
}
