import { access, readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { startLocalUi } from "./local-ui.mjs";
import { startStagePreview, discoverStageSources } from "./stage-preview.mjs";
import { createUpdater } from "./updater.mjs";
import { readWallQueue,readWallImage,openWallMonitorVideo } from "./wall-queue.mjs";
import { directWallPlayerPort, prepareAutomaticWall } from "./direct-wall.mjs";
import { readRunnerSetup,saveRunnerSetup,runnerPortInUse } from "./runner-setup.mjs";
import { roomWorkerSettings } from "./room-worker-settings.mjs";
import { createManagedRunner } from "./managed-runner.mjs";
import { createDesktopAuthorization } from "./desktop-session.mjs";
import { readRunnerStatus } from "./venue-desktop.mjs";
import { createStageDirector, ecammRehearsalReady } from "./stage-director.mjs";
import { stageEcamm } from "./stage-ecamm.mjs";

const here=dirname(fileURLToPath(import.meta.url));
const configFile=resolve(process.argv[2] || `${homedir()}/Library/Application Support/FloBamaOccupancy/config.json`);
const configDir=dirname(configFile);
const raw=JSON.parse(await readFile(configFile,"utf8"));
const config={
  apiBase:String(raw.apiBase),runnerPort:Number(raw.runnerPort??4173),nativePath:resolve(raw.nativePath||`${here}/native/stage-native`),
  interlockPath:resolve(raw.interlockPath||`${configDir}/armed.json`),
};
const url=new URL(config.apiBase);
if(url.protocol!=="https:" && !(url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname))) throw new Error("Use an HTTPS FloBama OS URL.");
const desktop=createDesktopAuthorization();
let helperAvailable=await access(config.nativePath).then(()=>true,()=>false);
let runner=null,runnerBusy=false,runnerSetupBusy=false,wallQueue=null,wallBusy=false;
let wallPort=null;
const canViewWall=()=>desktop.active()?.modules.includes("wall")===true;
const refreshWall=async()=>{if(wallBusy)return;if(!canViewWall()){wallQueue=null;return;}wallBusy=true;try{const setup=await readRunnerSetup().catch(()=>null);
  const port=Number(setup?.paired?setup.bindPort:config.runnerPort), result=await readWallQueue(port);wallPort=port;wallQueue=canViewWall()?result:null;}finally{wallBusy=false;}};
const refreshRunner=async()=>{if(runnerBusy)return;runnerBusy=true;try{const setup=await readRunnerSetup().catch(()=>null);runner=await readRunnerStatus(Number(setup?.paired?setup.bindPort:config.runnerPort));}finally{runnerBusy=false;}};
const shutdown=new AbortController();
let updating=false;
const installedVersion=(await readFile(resolve(here,"VERSION"),"utf8")).trim();
const updater=createUpdater({configDir,current:installedVersion});
const managedRunner=createManagedRunner({entry:resolve(configDir,"runner-bundles",installedVersion,"index.mjs"),logFile:resolve(configDir,"logs","runner.log")});
const roomWorker=roomWorkerSettings({configDir,current:installedVersion});
const canManageRoom=actor=>!updating&&process.platform==="darwin"&&actor?.role==="admin"&&actor.localSettings&&actor.modules.includes("cameras");
const stageActor=()=>{
  const actor=desktop.active();
  return process.platform==="darwin"&&!updating&&actor?.role==="admin"
    &&actor.modules.includes("cameras")&&actor.modules.includes("production") ? actor.userId : null;
};
let stageDiscoveryBusy=false;
const rehearsalEcamm=stageEcamm({
  runnerPort:()=>config.runnerPort,
  loadClient:()=>import(pathToFileURL(resolve(configDir,"runner-bundles",installedVersion,"lib/ecamm/client.mjs")).href),
});
const stage=createStageDirector({
  nativePath:config.nativePath,startNative:startStagePreview,authorized:stageActor,
  readEcamm:rehearsalEcamm.read,takeEcamm:rehearsalEcamm.take,
});

await mkdir(configDir,{recursive:true,mode:0o700});
// Clear an old desktop release's arm file; the new desktop has no scanner.
await rm(config.interlockPath,{force:true});
void refreshRunner();
let lastAuthorizedActor=null;
const clearAuthorizationState=async()=>{stage.stop();};
const monitoringTimers=[
  setInterval(()=>stage.expire(),500),
  setInterval(()=>{if(lastAuthorizedActor&&!desktop.active()){desktop.clear();lastAuthorizedActor=null;void clearAuthorizationState();}},500),
  setInterval(()=>void refreshRunner(),4000),
  setInterval(()=>void refreshWall(),500),
];
const state=()=>{const actor=desktop.active();return {
  stageAllowed:Boolean(stageActor()),
  roomWorkerAllowed:Boolean(canManageRoom(actor)),
  wall:canViewWall()&&wallQueue&&Date.now()-wallQueue.at<8000?{...wallQueue,
    monitor:wallQueue.monitor?{id:wallQueue.monitor.id,loop:wallQueue.monitor.loop,offset:wallQueue.monitor.offset,clockKey:wallQueue.monitor.clockKey}:null,
    items:wallQueue.items.map(({previewAsset,monitorAsset,...item})=>({...item,hasPreview:Boolean(previewAsset)}))}:null,
  desktop:actor?{name:actor.name,role:actor.role,modules:actor.modules,localSettings:actor.localSettings,configureRunner:actor.configureRunner,runnerStatus:actor.runnerStatus}:null,
  runner:actor?.runnerStatus?runner:null,helperAvailable:Boolean(stageActor()&&helperAvailable),
  update:updater.state(),runnerPort:config.runnerPort,updating,
}};
const ui=await startLocalUi({
  configDir,state,stageState:()=>stageActor()?stage.ping():null,stageFrame:id=>stageActor()?stage.frame(id):null,desktopChallenge:()=>desktop.challenge,
  wallVideo:async (id,range,signal)=>{
    const actor=desktop.active(),monitor=wallQueue?.monitor;
    if(!canViewWall()||!monitor||monitor.id!==id||Date.now()-wallQueue.at>8000)return null;
    const result=await openWallMonitorVideo(wallPort,monitor.asset,range,signal);
    if(actor?.userId!==desktop.active()?.userId||!canViewWall()||wallQueue?.monitor?.id!==id){
      await result?.body.cancel().catch(()=>{});return null;
    }
    return result;
  },
  canViewWall,
  wallImage:async (index,key)=>{
    if(!canViewWall()||!wallQueue||Date.now()-wallQueue.at>8000)return null;
    const item=wallQueue.items[index];const asset=item?.previewAsset;if(!asset||item.previewKey!==key)return null;
    const result=await readWallImage(wallPort,asset);return canViewWall()?result:null;
  },
  async onControl(input){
    if(!input||typeof input!=="object")return {ok:false,message:"Invalid operation."};
    if(input.action==="desktopLock"){
      desktop.clear();lastAuthorizedActor=null;await clearAuthorizationState("Desktop signed out or locked.");return {ok:true};
    }
    if(input.action==="desktopAuthorize"){
      const before=desktop.active();
      if(!(await desktop.accept(input.grant)))return {ok:false,message:"Staff authorization could not be verified."};
      const actor=desktop.active();
      if(!actor)return {ok:false,message:"Staff authorization expired."};
      if(!before||before.userId!==actor.userId||before.role!==actor.role||before.modules.join()!==actor.modules.join())await clearAuthorizationState("Staff account or permissions changed.");
      if(desktop.active()?.userId!==actor.userId)return {ok:false,message:"Staff authorization changed."};
      lastAuthorizedActor=actor.userId;void refreshWall();
      // The native host needs the same validated Runner permission as the Settings UI.
      return {ok:true,actor:{name:actor.name,role:actor.role,modules:actor.modules,configureRunner:actor.configureRunner}};
    }
    if(input.action==="updateCheck"){
      try{await updater.check();return {ok:true,message:updater.state().message};}
      catch(error){return {ok:false,message:error.message};}
    }
    if(input.action==="updateInstall"){
      if(updating||runnerSetupBusy||roomWorker.isBusy()||process.platform!=="darwin")return {ok:false,message:"Finish setup before updating on the Mac."};
      updating=true;stage.stop();
      try{await updater.stage(input.version);return {ok:true,message:updater.state().message,restart:true};}
      catch(error){updating=false;return {ok:false,message:error.message};}
    }
    if(updating)return {ok:false,message:"Update in progress. Rehearsal previews are disabled."};
    const actor=desktop.active();
    if(!actor)return {ok:false,message:"Sign in to FloBama OS before using venue tools."};
    if(input.action==="roomWorkerStatus"||input.action==="roomWorkerInstall"){
      if(!canManageRoom(actor))return {ok:false,message:"Cameras administrator access on this Mac is required."};
      const authorized=()=>desktop.active()?.userId===actor.userId&&canManageRoom(desktop.active());
      if(input.action==="roomWorkerInstall"){
        if(input.confirmation!=="IDLE_ROOM_VIEW_WORKER")return {ok:false,message:"Confirm the booth is idle first."};
        const result=await roomWorker.replace({source:input.source,authorized});
        return authorized()?{...result,roomWorker:await roomWorker.status()}:result;
      }
      const worker=await roomWorker.status();
      return authorized()?{ok:true,roomWorker:worker}:{ok:false,message:"Desktop authorization changed."};
    }
    if(typeof input.action==="string"&&input.action.startsWith("stage")){
      if(input.action==="stageStop"){stage.stop();return {ok:true,message:"Stage previews stopped."};}
      const user=stageActor();
      if(!user)return {ok:false,message:"Stage rehearsal requires Cameras and Production admin access on the Mac."};
      if(input.action==="stageDiscover"){
        // Listing source names creates no receiver and cannot move cameras or change Ecamm.
        if(!helperAvailable)return {ok:false,message:"NDI helper not installed. In Settings, choose Set up / repair NDI."};
        if(stageDiscoveryBusy)return {ok:false,message:"Already looking for local NDI feeds."};
        stageDiscoveryBusy=true;
        try{
          const result=await discoverStageSources(config.nativePath,shutdown.signal);
          if(user!==stageActor())return {ok:false,message:"Staff authorization changed."};
          const sources=Array.isArray(result.sources)?result.sources.filter(n=>typeof n==="string").slice(0,200):[];
          return {ok:true,sources,message:sources.length
            ? "Found "+sources.length+" local NDI "+(sources.length===1?"feed.":"feeds.")+" Choose your two stage cameras below."
            : "No NDI feeds found. Check macOS Privacy & Security → Local Network and confirm the cameras appear in NDI Video Monitor on this Mac."};
        }catch{return {ok:false,message:"The NDI helper could not run. Use Settings → Set up / repair NDI, then try again."};}
        finally{stageDiscoveryBusy=false;}
      }
      if(input.action==="stageStart"){
        if(!helperAvailable)return {ok:false,message:"The local NDI helper is not installed on this Mac."};
        if(input.confirmation!=="OFF_AIR_REHEARSAL")return {ok:false,message:"Confirm this is an off-air rehearsal."};
        try{
          if(!ecammRehearsalReady(await rehearsalEcamm.read())||user!==stageActor())return {ok:false,message:"Ecamm is not idle in Preview Mode on this Mac."};
        }catch{return {ok:false,message:"Start the booth Local Runner and connect Ecamm first."};}
        return stage.start(input);
      }
      if(input.action==="stageScenes")return stage.scenes();
      if(input.action==="stageLock")return stage.lock(input);
      if(input.action==="stageTake")return stage.take(input);
      return {ok:false,message:"Invalid stage operation."};
    }
    if(input.action==="directWallPrepare"){
      if(!actor.configureRunner||process.platform!=="darwin")return {ok:false,message:"Mac administrator Screens access is required."};
      try {
        const authorized=()=>!updating&&desktop.active()?.userId===actor.userId&&desktop.active()?.configureRunner===true;
        if(input.startup===true){
          if(runnerSetupBusy)return {ok:false,message:"3DTV startup skipped: Local Runner setup is busy."};
          runnerSetupBusy=true;
          try{
            return await prepareAutomaticWall({readSetup:readRunnerSetup,authorized,
              start:()=>managedRunner.start({defaultPort:config.runnerPort,authorized,directOnly:true})});
          }finally{runnerSetupBusy=false;}
        }
        const port=await directWallPlayerPort(await readRunnerSetup());
        if(!authorized())return {ok:false,message:"Your desktop authorization changed."};
        return port?{ok:true,port}:{ok:false,message:"The paired Local Runner on this Mac is not serving the LED player."};
      }catch{return {ok:false,message:"Could not verify the local LED player."};}
    }
    if(["runnerSetupRead","runnerSetupSave","runnerOpen"].includes(input.action)){
      if(!actor.configureRunner||process.platform!=="darwin")return {ok:false,message:"Mac administrator Screens access is required."};
      try{
        if(input.action==="runnerSetupRead")return {ok:true,runnerSetup:await readRunnerSetup()};
        if(input.action==="runnerOpen"){
          if(runnerSetupBusy)return {ok:false,message:"Wait for setup to finish."};
          runnerSetupBusy=true;
          try{
            return await managedRunner.start({defaultPort:config.runnerPort,
              authorized:()=>!updating&&desktop.active()?.userId===actor.userId&&desktop.active()?.configureRunner===true});
          }finally{runnerSetupBusy=false;}
        }
        // Refuse to alter an existing runner while active. No automatic restart.
        if(managedRunner.isStarting())return {ok:false,message:"Local Runner is active. Change its setup only when it is safe and stopped."};
        if((await Promise.all([...new Set([4173,config.runnerPort,Number((await readRunnerSetup()).bindPort)])].map(runnerPortInUse))).some(Boolean))return {ok:false,message:"A Local Runner port is in use. Stop the existing runner or resolve the port conflict outside show time before changing setup."};
        if(runnerSetupBusy)return {ok:false,message:"Finish the active operation before configuring the runner."};
        runnerSetupBusy=true;
        const authorized=()=>desktop.active()?.userId===actor.userId&&desktop.active()?.configureRunner===true;
        try{
          const runnerSetup=await saveRunnerSetup(input,{authorized});
          return {ok:true,runnerSetup,message:"Runner configuration saved. Start Local Runner when it is safe to do so."};
        }finally{runnerSetupBusy=false;}
      }catch(error){return {ok:false,message:String(error.message).slice(0,220)};}
    }
    if(input.action==="runnerPort"&&!actor.localSettings)return {ok:false,message:"Administrator Settings access is required."};
    if(input.action==="openModule")return {ok:false,message:"Venue controls now run entirely inside the desktop app. Update FloBama OS."};
    if(input.action==="repairNDI"){
      if(!stageActor())return {ok:false,message:"Stage Director administrator access is required."};
      stage.stop();updating=true;
      try{await writeFile(resolve(configDir,"repair-ndi"),"1",{mode:0o600});return {ok:true,restart:true,message:"Restarting for NDI setup."};}
      catch{updating=false;return {ok:false,message:"Could not request NDI setup."};}
    }
    if(input.action==="runnerPort"){
      if(!Number.isInteger(input.port)||input.port<1||input.port>65535)return {ok:false,message:"Choose a valid Local Runner port."};
      stage.stop();
      const saved={...raw,runnerPort:input.port};
      await writeFile(configFile+".tmp",JSON.stringify(saved,null,2),{mode:0o600});
      await rename(configFile+".tmp",configFile);Object.assign(raw,saved);config.runnerPort=input.port;runner=null;void refreshRunner();
      return {ok:true,message:"Local Runner port saved."};
    }
    return {ok:false,message:"Unknown action."};
  }
});
for(const sig of ["SIGTERM","SIGINT"])process.on(sig,()=>shutdown.abort());
try{
  while(!shutdown.signal.aborted)await delay(60000,undefined,{signal:shutdown.signal}).catch(()=>{});
}finally{
  monitoringTimers.forEach(clearInterval);stage.stop();
  await ui.close();
}
