import { execFile, spawn } from "node:child_process";
import { access, constants, open } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { readRunnerSetup, runnerConfigPath, runnerPortInUse } from "./runner-setup.mjs";
import { readRunnerStatus } from "./venue-desktop.mjs";

const exec=promisify(execFile);
const unavailable={ok:false,message:"Could not check for existing Runner processes. Nothing was started."};
function matchesRunner(command){
  return command.includes("/FloBama Local Runner.app/Contents/Resources/app/index.mjs")||
    command.includes("/FloBama Local Runner.app/Contents/MacOS/local-runner")||
    command.includes("/clients/local-runner/index.mjs")||
    command.includes("/FloBamaOccupancy/runner-bundles/")&&command.includes("/index.mjs")||
    command.includes(runnerConfigPath)&&command.includes("index.mjs");
}
async function otherRunnerExists(){
  // An installed legacy LaunchAgent can restart independently. Leave it alone
  // even if it has not bound the HTTP port yet.
  try{
    await exec("/bin/launchctl",["print","gui/"+process.getuid()+"/com.flobama.local-runner"],{timeout:1600,maxBuffer:256*1024});
    return true;
  }catch(error){if(typeof error.code!=="number"||error.killed)throw error;}
  const {stdout}=await exec("/bin/ps",["-axww","-o","command="],{timeout:1600,maxBuffer:4*1024*1024});
  return stdout.split("\n").some(matchesRunner);
}
export function createManagedRunner({
  entry,logFile,readSetup=readRunnerSetup,configPath=runnerConfigPath,portInUse=runnerPortInUse,
  status=readRunnerStatus,existing=otherRunnerExists,spawnProcess=spawn,fileAccess=access,openLog=open,
  sleep=delay,
}){
  let busy=false,child=null;
  async function start({authorized,defaultPort=4173,directOnly=false}){
    if(!authorized())return {ok:false,message:"Your desktop authorization changed."};
    if(busy)return {ok:false,message:"Local Runner is already starting."};
    busy=true;
    try{
      const setup=await readSetup(),port=Number(setup.bindPort);
      if(!Number.isInteger(port)||port<1||port>65535)return {ok:false,message:"Check the saved Local Runner port in Settings."};
      const running=await status(port);
      if(running.reachable)return {ok:true,message:"Local Runner is already running on this Mac. Nothing was restarted."};
      if(child)return {ok:false,message:"Local Runner has already started but is not serving playback yet. See runner.log if it stays offline."};
      if(setup.bindHost!=="127.0.0.1")return {ok:false,message:"The built-in Runner requires a 127.0.0.1 listener. Existing settings were not changed."};
      if(!setup.paired)return {ok:false,message:"Pair this Mac in Local Runner setup before starting playback."};
      try{
        const probes=await Promise.all([...new Set([port,defaultPort,4173])].map(portInUse));
        if(probes.some(Boolean)||await existing())return {ok:false,message:"Another Runner or local service is using this Mac. Nothing was stopped or restarted."};
      }catch{return unavailable;}
      try{await fileAccess(entry,constants.R_OK);}
      catch{return {ok:false,message:"Install the packaged FloBama OS Mac app to use the built-in Runner."};}
      const log=await openLog(logFile,"a",0o600);
      try{
        if(!authorized())return {ok:false,message:"Your desktop authorization changed."};
        // Same engine and private config; no new device or OBS configuration.
        // The foreground dashboard is not the Runner's lifetime owner.
        const processHandle=spawnProcess(process.execPath,[entry,configPath,...(directOnly?["--direct-wall-only"]:[])],{
          detached:true,stdio:["ignore",log.fd,log.fd],shell:false,
        });
        child=processHandle;
        let stopped=null;
        const stoppedWith=(code)=>{stopped=code??-1;if(child===processHandle)child=null;};
        processHandle.once("exit",stoppedWith);
        processHandle.once("error",()=>stoppedWith(-1));
        const launched=await new Promise(resolve=>{
          processHandle.once("spawn",()=>resolve(true));
          processHandle.once("error",()=>resolve(false));
        });
        if(!launched)return {ok:false,message:"Could not launch the built-in Runner. See runner.log."};
        processHandle.unref();
        const exitMessage=()=>stopped===77?"Local Runner needs a new pairing code.":
          stopped===78?"3DTV startup skipped: the Runner is in performance mode.":"Local Runner exited before ready. See runner.log.";
        for(let i=0;i<8;i++){
          if(stopped!==null)return {ok:false,message:exitMessage()};
          if((await status(port)).reachable)return {ok:true,message:"Built-in Local Runner is ready on this Mac."};
          await sleep(500);
        }
        if(stopped!==null)return {ok:false,message:exitMessage()};
        return {ok:true,starting:true,message:"Local Runner is starting. The dashboard will update when its feed is ready."};
      }finally{await log.close();}
    }catch{return {ok:false,message:"Could not start the built-in Runner. Check the installation and runner.log."};}
    finally{busy=false;}
  }
  return {start,isStarting:()=>busy||Boolean(child)};
}
