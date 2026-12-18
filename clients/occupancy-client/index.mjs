import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { localInterlock, localEcammStatus, OPERATOR_SCAN_MODE, createApi, connectionError, nativeCommand, performScan, sweepSubtotal, nextManagedTeachingSlot, cleanTaughtZones, usableFraming, savedSweepReferences } from "./lib.mjs";
import { startLocalUi } from "./local-ui.mjs";
import { createLiveMonitor } from "./live-monitor.mjs";
import { createUpdater } from "./updater.mjs";
import { readWallQueue,readWallImage,openWallMonitorVideo } from "./wall-queue.mjs";
import { directWallPlayerPort, prepareAutomaticWall } from "./direct-wall.mjs";
import { readRunnerSetup,saveRunnerSetup,runnerPortInUse } from "./runner-setup.mjs";
import { createManagedRunner } from "./managed-runner.mjs";
import { createDesktopAuthorization, DESKTOP_ORIGIN } from "./desktop-session.mjs";
import { occupancyEnabled, readRunnerStatus } from "./venue-desktop.mjs";

const here=dirname(fileURLToPath(import.meta.url));
const configFile=resolve(process.argv[2] || `${homedir()}/Library/Application Support/FloBamaOccupancy/config.json`);
const configDir=dirname(configFile);
const raw=JSON.parse(await readFile(configFile,"utf8"));
const config={
  apiBase:String(raw.apiBase),token:String(raw.token??""),runnerPort:Number(raw.runnerPort??4173),nativePath:resolve(raw.nativePath||`${here}/native/occupancy-native`),
  interlockPath:resolve(raw.interlockPath||`${configDir}/armed.json`),
};
const url=new URL(config.apiBase);
if(url.protocol!=="https:" && !(url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname))) throw new Error("Use an HTTPS FloBama OS URL.");
const desktop=createDesktopAuthorization();
const cameraAccess=()=>desktop.active()?.occupancy===true&&new URL(config.apiBase).origin===DESKTOP_ORIGIN;
let enabled=occupancyEnabled(raw);
let helperAvailable=await access(config.nativePath).then(()=>true,()=>false);
let runner=null,runnerBusy=false,runnerSetupBusy=false,wallQueue=null,wallBusy=false;
let wallPort=null;
const canViewWall=()=>desktop.active()?.modules.includes("wall")===true;
const refreshWall=async()=>{if(wallBusy)return;if(!canViewWall()){wallQueue=null;return;}wallBusy=true;try{const setup=await readRunnerSetup().catch(()=>null);
  const port=Number(setup?.paired?setup.bindPort:config.runnerPort), result=await readWallQueue(port);wallPort=port;wallQueue=canViewWall()?result:null;}finally{wallBusy=false;}};
const refreshRunner=async()=>{if(runnerBusy)return;runnerBusy=true;try{const setup=await readRunnerSetup().catch(()=>null);runner=await readRunnerStatus(Number(setup?.paired?setup.bindPort:config.runnerPort));}finally{runnerBusy=false;}};
const saveSettings=async patch=>{const saved={...raw,...patch};await writeFile(configFile+".tmp",JSON.stringify(saved,null,2),{mode:0o600});await rename(configFile+".tmp",configFile);Object.assign(raw,saved);};
let requestApi=createApi(config);
const shutdown=new AbortController();
let calibrationUntil=0,calibrationEpoch=0,calibrationBusy=false,lastCalibrationSource=null;
let teachingPool=null, teachingProtected=null, lastCalibrationTarget=null, joystickSession=null, setupBusy=false;
let verifiedViews=new Map(), lastRecall=null;
const banks=()=>Array.isArray(raw.teachingBanks)?raw.teachingBanks:[];
const updateBank=bank=>[...banks().filter(b=>b?.camera!==bank.camera||b?.target!==bank.target),bank];
const taughtZones=()=>lastCalibrationSource&&raw.teachingDraft?.camera===lastCalibrationSource&&raw.teachingDraft?.target===lastCalibrationTarget
  ?cleanTaughtZones(raw.teachingDraft.zones):[];
let activeController=null,manualQueued=false,uiSeenAt=0,serial=0,armedUntil=null;
let frames=[],total=null,completedAt=null,sweepState="idle",sweepZones=0,scanning=false,connected=false,ready=false;
let status=enabled?"Connecting…":"Disabled",reason=enabled?"Local scans are disabled.":"Occupancy is optional. Enable it in Settings.",previewState="";
let lastConnectionError="", lastErrorAt=0, reconnecting=false, connectionGeneration=0, updating=false;
const installedVersion=(await readFile(resolve(here,"VERSION"),"utf8")).trim();
const updater=createUpdater({configDir,current:installedVersion});
const managedRunner=createManagedRunner({entry:resolve(configDir,"runner-bundles",installedVersion,"index.mjs"),logFile:resolve(configDir,"logs","runner.log")});
const recordConnectionError=(error)=>{
  const message=connectionError(error);
  if(message!==lastConnectionError||Date.now()-lastErrorAt>60000){
    console.error(new Date().toISOString()+" [connection] "+message);
    lastErrorAt=Date.now();
  }
  lastConnectionError=message;
  return message;
};
await mkdir(configDir,{recursive:true,mode:0o700});
// Every restart is disarmed. Never silently inherit earlier permission to move a camera.
await rm(config.interlockPath,{force:true});
const local=async()=>{
  if(!cameraAccess())return {localReady:false,localReason:"Sign in with camera permissions on FloBama OS."};
  if(!enabled)return {localReady:false,localReason:"Occupancy is disabled."};
  if(updating)return {localReady:false,localReason:"Installing update; camera movement disabled."};
  if(Date.now()-uiSeenAt>10000)return {localReady:false,localReason:"Open the local Occupancy app to authorize scanning."};
  return {...await localInterlock(config),singleZone:true};
};
const disarm=async(message="Local scans disabled.")=>{
  calibrationUntil=0;calibrationEpoch++;lastRecall=null;verifiedViews.clear();teachingPool=null;joystickSession=null;lastCalibrationSource=null;lastCalibrationTarget=null;monitor.setCalibrationKey(null);
  manualQueued=false;
  armedUntil=null;
  ready=false;
  activeController?.abort(new Error(message));
  await rm(config.interlockPath,{force:true});
  reason=message;
  return {ok:true,message};
};
let lastPoll=0;
const api=async payload=>{
  const generation=connectionGeneration;
  const result=await requestApi(payload);
  if(generation!==connectionGeneration)throw Error("Connection changed");
  lastPoll=Date.now();connected=true;lastConnectionError="";return result;
};
const monitor=createLiveMonitor({
  nativePath:config.nativePath,remoteRequest:payload=>requestApi(payload),
  checkLocal:()=>localEcammStatus(config),isWindowOpen:()=>cameraAccess()&&enabled&&Date.now()-uiSeenAt<=10000&&!shutdown.signal.aborted&&!updating,
});
void refreshRunner();
let lastAuthorizedActor=null;
const clearAuthorizationState=async(message)=>{
  connectionGeneration++;connected=false;lastPoll=0;
  await disarm(message);monitor.reset();frames=[];total=null;completedAt=null;sweepState="idle";sweepZones=0;previewState="";
};
const monitoringTimers=[
  setInterval(()=>{if(lastAuthorizedActor&&!desktop.active()){desktop.clear();lastAuthorizedActor=null;void clearAuthorizationState("Staff permission check expired. Sign in or reconnect.");}},500),
  setInterval(()=>void refreshRunner(),4000),
  setInterval(()=>void refreshWall(),500),
  setInterval(()=>monitor.reconcile(),250),
  setInterval(()=>void monitor.checkLocalNow(),550),
  setInterval(()=>void monitor.checkCloudNow(),650),
];
const state=()=>{const actor=desktop.active(),camera=cameraAccess();return {
  wall:canViewWall()&&wallQueue&&Date.now()-wallQueue.at<8000?{...wallQueue,
    monitor:wallQueue.monitor?{id:wallQueue.monitor.id,loop:wallQueue.monitor.loop,offset:wallQueue.monitor.offset,clockKey:wallQueue.monitor.clockKey}:null,
    items:wallQueue.items.map(({previewAsset,monitorAsset,...item})=>({...item,hasPreview:Boolean(previewAsset)}))}:null,
  desktop:actor?{name:actor.name,role:actor.role,modules:actor.modules,occupancy:actor.occupancy,configureOccupancy:actor.configureOccupancy,localSettings:actor.localSettings,configureRunner:actor.configureRunner,runnerStatus:actor.runnerStatus}:null,
  connected:camera&&connected&&Date.now()-lastPoll<10000,scanning:camera&&scanning,ready:camera&&ready&&Date.now()-uiSeenAt<=10000,
  occupancy:{enabled:camera&&enabled,paired:camera&&/^[A-Za-z0-9_-]{43}$/.test(config.token),helperAvailable:camera&&helperAvailable},runner:actor?.runnerStatus?runner:null,
  update:updater.state(),runnerPort:config.runnerPort,updating,
  connection:{address:url.protocol==='https:'?new URL(config.apiBase).origin:"Local test",error:camera?lastConnectionError:"",lastSuccess:camera&&lastPoll?new Date(lastPoll).toISOString():null,connecting:reconnecting},
  armed:camera&&Boolean(armedUntil&&Date.parse(armedUntil)>Date.now()),armedUntil:camera?armedUntil:null,total:camera?total:null,completedAt:camera?completedAt:null,status:camera?status:"Restricted",reason:camera?reason:"Camera access is not available.",previewState:camera?previewState:"",monitor:camera?monitor.state():null,
  calibration:camera&&actor?.configureOccupancy?{open:calibrationUntil>Date.now(),busy:calibrationBusy,taught:taughtZones(),pool:!!teachingPool,nextSlot:nextManagedTeachingSlot(teachingPool,teachingProtected,taughtZones())}:null,
  sweepState:camera?sweepState:"idle",sweepZones:camera?sweepZones:0,runningTotal:camera?sweepSubtotal(frames,sweepState):null,
  frames:camera?frames.map(({preview,...frame})=>({...frame,hasImage:Boolean(preview),detections:preview?.detections??[]})):[],
}};
const ui=await startLocalUi({
  configDir,state,desktopChallenge:()=>desktop.challenge,canViewFrames:cameraAccess,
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
  },onSeen:()=>{uiSeenAt=Date.now()},
  frameById:id=>frames.find(f=>f.id===id)?.preview,
  liveFrame:after=>monitor.frame(after),
  async onControl(input){
    if(!input||typeof input!=="object")return {ok:false,message:"Invalid operation."};
    if(input.action==="disarm")return disarm();
    if(input.action==="leaveOccupancy"){await disarm("Occupancy closed; scans disabled.");monitor.reset();return {ok:true};}
    if(input.action==="desktopLock"){
      desktop.clear();lastAuthorizedActor=null;await clearAuthorizationState("Desktop signed out or locked.");return {ok:true};
    }
    if(input.action==="desktopAuthorize"){
      const before=desktop.active();
      if(!(await desktop.accept(input.grant)))return {ok:false,message:"Staff authorization could not be verified."};
      const actor=desktop.active();
      if(!actor)return {ok:false,message:"Staff authorization expired."};
      if(!before||before.userId!==actor.userId||before.occupancy!==actor.occupancy||before.configureOccupancy!==actor.configureOccupancy)await clearAuthorizationState("Staff account or permissions changed. Scans disabled.");
      if(desktop.active()?.userId!==actor.userId)return {ok:false,message:"Staff authorization changed."};
      lastAuthorizedActor=actor.userId;void refreshWall();
      // The native host needs the same validated Runner permission as the Settings UI.
      return {ok:true,actor:{name:actor.name,role:actor.role,modules:actor.modules,occupancy:actor.occupancy,configureRunner:actor.configureRunner}};
    }
    if(input.action==="updateCheck"){
      try{await updater.check();return {ok:true,message:updater.state().message};}
      catch(error){return {ok:false,message:error.message};}
    }
    if(input.action==="updateInstall"){
      if(updating||scanning||reconnecting||calibrationBusy||process.platform!=="darwin")return {ok:false,message:"Stop any active scan before updating on the Mac."};
      updating=true;connectionGeneration++;
      await disarm("Installing update; scans disabled.");
      monitor.reset();
      try{await updater.stage(input.version);return {ok:true,message:updater.state().message,restart:true};}
      catch(error){updating=false;return {ok:false,message:error.message};}
    }
    if(updating)return {ok:false,message:"Update in progress. Camera movement and live AI are disabled."};
    const actor=desktop.active();
    if(!actor)return {ok:false,message:"Sign in to FloBama OS before using venue tools."};
    if(["arm","scan","liveStart","liveSelect","liveRate","liveStop"].includes(input.action)&&!cameraAccess())
      return {ok:false,message:"Your account cannot operate Occupancy."};
    if(["occupancyToggle","repairNDI","reconnect"].includes(input.action)&&!actor.configureOccupancy)
      return {ok:false,message:"Only an administrator with camera access can configure Occupancy."};
    if(["readSweepPlan","pauseSweepPlan","saveSweepPlan","enableSweepPlan"].includes(input.action)){
      if(!actor.configureOccupancy||!cameraAccess()||process.platform!=="darwin")
        return {ok:false,message:"Administrator camera access is required on the Mac."};
      if(setupBusy||calibrationBusy||reconnecting)return {ok:false,message:"Finish the current camera action first."};
      const operation={readSweepPlan:"setupRead",pauseSweepPlan:"setupPause",saveSweepPlan:"setupSave",enableSweepPlan:"setupEnable"}[input.action];
      if(operation==="setupEnable"&&(calibrationUntil>Date.now()||scanning||armedUntil||!enabled||!helperAvailable))
        return {ok:false,message:"End Camera Setup and make sure local recording and scanning are off first."};
      if(operation==="setupSave"&&(scanning||armedUntil))return {ok:false,message:"Keep local scanning off while saving the sweep."};
      if(operation==="setupSave"&&(input.sourceKey!==lastCalibrationSource||calibrationUntil<=Date.now()||
          !Array.isArray(input.zones)||!input.zones.length||input.zones.some(z=>!verifiedViews.has(z?.preset))||
          !input.zones.some(z=>z.preset===input.returnPreset)))
        return {ok:false,message:"Preview and confirm each view in Camera Setup. Pick one of those verified views as the return position."};
      const proof=desktop.proof();
      const reference=operation==="setupSave"?{sourceKey:input.sourceKey,target:lastCalibrationTarget,returnPreset:input.returnPreset,
        views:input.zones.map(z=>({preset:z.preset,label:typeof z.label==="string"?z.label.trim():"",framing:verifiedViews.get(z.preset)}))}:null;
      setupBusy=true;
      try{
        if(operation==="setupPause")await disarm("Local scans paused for setup.");
        const fields=operation==="setupSave"?{sourceKey:input.sourceKey,zones:input.zones,returnPreset:input.returnPreset,
          automatic:input.automatic,interval:input.interval,verified:input.verified}:{};
        if(operation==="setupEnable"){
          const saved=(await api({operation:"setupRead",proof})).setup;
          if(!saved||saved.revision!==input.revision||!savedSweepReferences(raw.sweepReference,{
              sourceKey:saved.sourceKey,source:raw.sweepReference?.target,zones:saved.zones,returnPreset:saved.returnPreset}))
            return {ok:false,message:"Verify and save this sweep on this Mac before enabling it."};
        }
        const result=await api({operation,proof,revision:input.revision,...fields});
        if(!result.ok)return result;
        if(operation==="setupSave"){
          const draft=raw.teachingDraft?.camera===input.sourceKey?raw.teachingDraft:null;
          const retained=cleanTaughtZones(draft?.zones).filter(z=>!input.zones.some(x=>x.preset===z.preset));
          await saveSettings({sweepReference:reference,
            ...(draft?{teachingDraft:retained.length?{...draft,zones:retained}:null}:{} )});
        }
        if(operation==="setupRead")return {...result,setup:{...result.setup,captured:raw.teachingDraft?.camera===result.setup?.sourceKey?cleanTaughtZones(raw.teachingDraft.zones):[]}};
        const latest=await api({operation:"setupRead",proof:desktop.proof()}).catch(()=>null);
        return {...result,setup:latest?.setup};
      }catch(error){return {ok:false,message:connectionError(error)};}
      finally{setupBusy=false;}
    }
    if(["beginCalibration","endCalibration","moveCalibration","saveCalibration","recallCalibration","verifyCalibrationView","reserveTeachingSlots","teachZone","startJoystick","stopJoystick"].includes(input.action)){
      if(!actor.configureOccupancy||!cameraAccess()||process.platform!=="darwin")return {ok:false,message:"Occupancy administrator access required on the Mac."};
      if(input.action==="stopJoystick"){
        if(joystickSession===input.gesture)joystickSession=null;
        return {ok:true};
      }
      if(input.action==="endCalibration"){calibrationUntil=0;calibrationEpoch++;teachingPool=null;joystickSession=null;monitor.setCalibrationKey(null);return {ok:true,message:"Camera adjustment ended. Scans remain disabled."};}
      if(!enabled||!helperAvailable||Date.now()-uiSeenAt>10000||scanning||armedUntil||reconnecting||calibrationBusy||setupBusy)return {ok:false,message:"Stop scans and verify the NDI helper before adjusting the camera."};
      const generation=calibrationEpoch;
      const authorized=()=>calibrationEpoch===generation&&cameraAccess()&&desktop.active()?.userId===actor.userId&&desktop.active()?.configureOccupancy===true&&
        !scanning&&!armedUntil&&!updating&&!reconnecting&&!shutdown.signal.aborted&&Date.now()-uiSeenAt<=10000;
      const permit=async()=>{
        if(!authorized())throw Error("Camera setup permission expired.");
        const sourceKey=input.action==="beginCalibration"?input.sourceKey:lastCalibrationSource;
        const reply=await api(sourceKey?{operation:"calibrate",sourceKey,proof:desktop.proof()}:{operation:"calibrate"});
        if(reply.allowed!==true||typeof reply.source!=="string"||typeof reply.sourceKey!=="string")throw Error(reply.reason||"Camera setup unavailable.");
        if(!authorized())throw Error("Camera setup permission expired.");
        return reply;
      };
      if(input.action==="beginCalibration"&&input.confirmation!=="OFF_SHOW")return {ok:false,message:"Confirm the camera is off-show and other controllers are isolated."};
      if(input.action!=="beginCalibration"&&calibrationUntil<=Date.now())return {ok:false,message:"Open Camera Setup again."};
      if(input.action==="startJoystick"){
        if(!/^[0-9a-f-]{36}$/.test(input.gesture??""))return {ok:false};
        joystickSession=input.gesture;
        return {ok:true};
      }
      if(input.action==="moveCalibration"&&!["left","right","up","down","zoomin","zoomout"].includes(input.direction))return {ok:false,message:"Choose a camera adjustment."};
      if(["saveCalibration","recallCalibration"].includes(input.action)&&(!Number.isInteger(input.preset)||input.preset<0||input.preset>99))return {ok:false,message:"Enter a preset slot from 0 to 99."};
      if(input.action==="saveCalibration"&&input.confirmPreset!==input.preset)return {ok:false,message:"Confirm the exact slot before saving."};
      calibrationBusy=true;
      try{
        const target=await permit();
        if(input.action==="beginCalibration"){
          calibrationUntil=Date.now()+600000;lastRecall=null;verifiedViews.clear();
          lastCalibrationSource=target.sourceKey;lastCalibrationTarget=target.source;
          teachingPool=banks().find(b=>b?.camera===target.sourceKey&&b?.target===target.source)??null;
          teachingProtected=target.protectedSlots;joystickSession=null;
          const previous=taughtZones();
          if(previous.length&&previous.every(z=>target.configuredSlots?.includes(z.preset)))await saveSettings({teachingDraft:null});
          monitor.setCalibrationKey(target.sourceKey);monitor.setRequested(true);
          return {ok:true,message:"Camera Setup ready. Use short adjustments while watching the live view."};
        }
        if(target.sourceKey!==lastCalibrationSource||target.source!==lastCalibrationTarget)throw Error("Scan camera changed; reopen Camera Setup.");
        teachingProtected=target.protectedSlots;
        if(input.action==="verifyCalibrationView"){
          const now=Date.now(), frame=monitor.frame(0)?.frame;
          if(!lastRecall||lastRecall.preset!==input.preset||lastRecall.revision!==target.revision||
              !frame?.preview||frame.capturedAtMs<lastRecall.at+3000||now-frame.capturedAtMs>2500||
              calibrationUntil<=now)
            throw Error("Recall the view again and wait for a fresh picture before confirming.");
          if(!usableFraming(frame.framing))
            throw Error("This picture is too dark or lacks detail. Adjust the camera and verify the view again.");
          verifiedViews.set(input.preset,frame.framing);
          return {ok:true,message:"View confirmed for this sweep."};
        }
        if(input.action==="reserveTeachingSlots"){
          const previous=banks().find(b=>b?.camera===target.sourceKey&&b?.target===target.source);
          const pool={first:input.first,count:input.count,camera:target.sourceKey,target:target.source,used:previous?.used??[]};
          if(input.confirmation!=="UNUSED_SLOTS"||nextManagedTeachingSlot(pool,teachingProtected,taughtZones())==null)
            throw Error("Choose a verified-empty block of up to 24 camera slots.");
          await saveSettings({teachingBanks:updateBank(pool)});
          teachingPool=pool;
          return {ok:true,message:"Free camera slots saved. Aim the camera and save each view."};
        }
        const teaching=input.action==="teachZone", drafts=taughtZones(), bankAtStore=teachingPool;
        const preset=teaching?nextManagedTeachingSlot(teachingPool,teachingProtected,drafts):input.preset;
        if(teaching&&preset==null)throw Error("No free teaching slots remain. Review your captured zones.");
        if(input.action==="saveCalibration"&&drafts.some(z=>z.preset===preset))throw Error("This slot belongs to a captured zone. Review it before changing the framing.");
        let label=typeof input.label==="string"?input.label.trim().slice(0,40):"";
        if(!label){let n=1;while(drafts.some(z=>z.label.toLowerCase()==="zone "+n))n++;label="Zone "+n;}
        if(teaching&&drafts.some(z=>z.label.toLowerCase()===label.toLowerCase()))throw Error("Choose a different zone name.");
        const gesture=input.gesture;
        if(gesture!==undefined&&joystickSession!==gesture)throw Error("Joystick released.");
        const verb=input.action==="moveCalibration"?"nudge":(teaching||input.action==="saveCalibration")?"store":"recall";
        const args=[verb,target.source,String(verb==="nudge"?input.direction:preset)];
        lastRecall=null;
        if(verb==="store")verifiedViews.delete(preset);
        const out=await nativeCommand(config)(args,undefined,async()=>{
          if(calibrationUntil<=Date.now())throw Error("Camera setup ended.");
          const next=await permit();
          if(calibrationUntil<=Date.now()||next.source!==target.source||next.sourceKey!==target.sourceKey)throw Error("Setup ended or the camera changed.");
          if(gesture!==undefined&&joystickSession!==gesture)throw Error("Joystick released.");
          if(teaching&&(next.revision!==target.revision||nextManagedTeachingSlot(teachingPool,next.protectedSlots,drafts)!==preset))
            throw Error("Scan settings changed; review the reserved slots again.");
        });
        if(out.ok!==true)throw Error("Camera did not accept the command.");
        if(verb==="recall"){verifiedViews.delete(preset);lastRecall={preset,at:Date.now(),revision:target.revision};}
        if(teaching){
          const bank={...bankAtStore,used:[...new Set([...bankAtStore.used,preset])]};
          await saveSettings({teachingBanks:updateBank(bank),teachingDraft:{camera:target.sourceKey,target:target.source,zones:[...drafts,{preset,label}]}});
          if(calibrationEpoch===generation&&calibrationUntil>Date.now())teachingPool=bank;
          return {ok:true,message:label+" captured. Aim away, then preview and confirm that it returns to this framing."};
        }
        return {ok:true,message:verb==="store"?"Preset "+input.preset+" save sent. Recall it to verify before adding the zone.":verb==="recall"?"Preset recall sent; verify the picture.":"Adjustment sent. Check the live picture."};
      }catch(error){return {ok:false,message:(error instanceof Error?error.message:"Camera setup unavailable.").slice(0,180)};}
      finally{calibrationBusy=false;}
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
        if(scanning||reconnecting||runnerSetupBusy)return {ok:false,message:"Finish the active operation before configuring the runner."};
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
    if(input.action==="occupancyToggle"){
      if(scanning||reconnecting||typeof input.enabled!=="boolean")return {ok:false,message:"Stop the current scan before changing modules."};
      if(input.enabled&&!/^[A-Za-z0-9_-]{43}$/.test(config.token))return {ok:false,message:"Pair Occupancy with a client token first."};
      await disarm("Local scans disabled.");monitor.reset();
      await saveSettings({occupancyEnabled:input.enabled});connectionGeneration++;enabled=input.enabled;connected=false;lastPoll=0;
      status=enabled?"Connecting…":"Disabled";reason=enabled?"Local scans disabled.":"Occupancy is disabled.";
      return {ok:true,message:reason};
    }
    if(input.action==="repairNDI"){
      if(scanning||reconnecting||process.platform!=="darwin")return {ok:false,message:"Stop the scan before repairing NDI on the Mac."};
      await disarm("Preparing NDI repair.");monitor.reset();updating=true;
      try{await writeFile(resolve(configDir,"repair-ndi"),"1",{mode:0o600});return {ok:true,restart:true,message:"Restarting for NDI setup."};}
      catch{updating=false;return {ok:false,message:"Could not request NDI setup."};}
    }
    if(!enabled&&["arm","scan","liveStart","liveSelect","liveRate"].includes(input.action))return {ok:false,message:"Enable Occupancy first."};
    if(!helperAvailable&&["arm","scan","liveStart"].includes(input.action))return {ok:false,message:"Set up the NDI helper first."};
    if(input.action==="runnerPort"){
      if(scanning||reconnecting||!Number.isInteger(input.port)||input.port<1||input.port>65535)return {ok:false,message:"Choose a valid Local Runner port after stopping the scan."};
      await disarm("Local Runner settings changed. Scans remain disabled.");
      monitor.reset();
      const saved={...raw,apiBase:config.apiBase,token:config.token,nativePath:config.nativePath,interlockPath:config.interlockPath,runnerPort:input.port};
      await writeFile(configFile+".tmp",JSON.stringify(saved,null,2),{mode:0o600});
      await rename(configFile+".tmp",configFile);Object.assign(raw,saved);config.runnerPort=input.port;runner=null;void refreshRunner();
      return {ok:true,message:"Local Runner port saved. Start Live AI again if needed."};
    }
    if(input.action==="liveStart"){monitor.setRequested(true);return {ok:true,message:"Starting read-only Live AI. This does not move the camera."};}
    if(input.action==="liveStop"){monitor.setRequested(false);return {ok:true,message:"Live AI stopped."};}
    if(input.action==="liveSelect")return monitor.select(input.key)?{ok:true,message:"Live camera selected."}:{ok:false,message:"Choose a registered camera after the current scan finishes."};
    if(input.action==="liveRate")return monitor.setRate(input.fps)?{ok:true,message:"Analysis rate updated."}:{ok:false,message:"Choose 2, 5, or 8 updates per second."};
    if(input.action==="arm"){
      if(process.platform!=="darwin"||Date.now()-uiSeenAt>10000||scanning||calibrationBusy||calibrationUntil>Date.now()||
         input.confirmation!=="OPERATOR_PAUSE"||!Number.isInteger(input.hours)||input.hours<1||input.hours>8)
        return {ok:false,message:"Confirm manual pause and controller isolation, then choose 1–8 hours."};
      const expires=new Date(Date.now()+input.hours*3600000).toISOString();
      const temp=config.interlockPath+".tmp";
      await writeFile(temp,JSON.stringify({scanMode:OPERATOR_SCAN_MODE,externalControllersIsolated:true,armedUntil:expires}),{mode:0o600});
      await rename(temp,config.interlockPath);
      armedUntil=expires;
      reason="Armed locally. Disable Scans before recording or going live.";
      return {ok:true,message:reason};
    }
    if(input.action==="reconnect"){
      if(scanning||reconnecting||setupBusy||calibrationBusy)return {ok:false,message:"Disable local scans before reconnecting."};
      let next;
      try{
        const address=new URL(input.apiBase);
        if(address.origin!==DESKTOP_ORIGIN||address.protocol!=="https:"||address.username||address.password||address.pathname!=="/"||
           !/^[A-Za-z0-9_-]{43}$/.test(input.token))throw Error();
        next={...config,apiBase:address.origin,token:input.token};
      }catch{return {ok:false,message:"Use the production FloBama OS address and a valid client token."};}
      reconnecting=true;connectionGeneration++;
      connected=false;lastPoll=0;
      await disarm("Local scans disabled during reconnection.");
      monitor.reset();
      try{
        const nextApi=createApi(next);
        await nextApi({operation:"poll",localReady:false,localReason:"Desktop token reconnection."});
        if(desktop.active()?.userId!==actor.userId||!desktop.active()?.configureOccupancy)throw Error("Staff authorization changed.");
        const temporary=configFile+".tmp";
        await writeFile(temporary,JSON.stringify({...raw,apiBase:next.apiBase,token:next.token,occupancyEnabled:true,runnerPort:next.runnerPort,nativePath:next.nativePath,interlockPath:next.interlockPath},null,2),{mode:0o600});
        await rename(temporary,configFile);
        Object.assign(config,next);Object.assign(raw,{apiBase:next.apiBase,token:next.token,occupancyEnabled:true});requestApi=nextApi;enabled=true;
        connected=true;lastPoll=Date.now();lastConnectionError="";
        reason="Local scans disabled.";status="Paused";
        console.info(new Date().toISOString()+" [connection] Reconnected to FloBama OS.");
        return {ok:true,message:"Reconnected. Scans remain disabled locally."};
      }catch(error){
        connected=false;status="Connection unavailable";reason=recordConnectionError(error);
        return {ok:false,message:reason};
      }finally{reconnecting=false;}
    }
    if(input.action==="scan"){
      if(scanning||manualQueued||!(await local()).localReady||!ready)
        return {ok:false,message:"Scan blocked: enable local scans and check the camera and zone settings."};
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
    const generation=connectionGeneration;
    try{
      if(calibrationUntil&&Date.now()>=calibrationUntil){calibrationUntil=0;monitor.setCalibrationKey(null);}
      if(!cameraAccess()||!enabled||reconnecting||updating||calibrationBusy||calibrationUntil>Date.now()){await delay(300);continue;}
      if(armedUntil&&(Date.parse(armedUntil)<=Date.now()||Date.now()-uiSeenAt>10000))
        await disarm("Local arming expired or the app window was closed.");
      const safety=await local();
      const manual=manualQueued;
      manualQueued=false;
      if(generation!==connectionGeneration||reconnecting||updating)continue;
      const response=await api({operation:"poll",...safety,...(manual?{manual:true}:{})});
      if(generation!==connectionGeneration||reconnecting||updating)continue;
      connected=true;lastPoll=Date.now();
      ready=safety.localReady&&!response.reason;
      reason=response.reason||safety.localReason||"";
      status=ready?"Ready to scan":"Paused";
      if(response.run){
        if(response.run.scanMode!==OPERATOR_SCAN_MODE){
          await api({operation:"finish",runId:response.run.id,revision:response.run.revision,error:"Server does not support operator-pause scans. Update FloBama OS."}).catch(()=>{});
          ready=false;status="Paused";reason="Waiting for the server’s operator-pause scan support.";continue;
        }
        scanning=true;sweepState="scanning";sweepZones=Array.isArray(response.run.zones)?Math.min(6,response.run.zones.length):0;ready=false;frames=[];previewState="";reason="";status="Starting scan";
        monitor.setScan(response.run);
        activeController=new AbortController();
        const stop=()=>activeController?.abort(shutdown.signal.reason);
        shutdown.signal.addEventListener("abort",stop,{once:true});
        if(shutdown.signal.aborted)stop();
        const nativeFallback=nativeCommand(config);
        const result=await performScan(response.run,{api,interlock:local,signal:activeController.signal,
          references:savedSweepReferences(raw.sweepReference,response.run),
          // Use the continuous Vision receiver for fresh zone captures whenever it
          // is showing this scan camera, avoiding duplicate analysis pipelines.
          native:async(args,signal,beforeMove)=>{
            if(args[0]==="count"){
              if(monitor.canCount(args[1])){
                try{return await monitor.countZone(args[1],Number(args[2]),Number(args[3]),signal,Array.from({length:(args.length-4)/4},(_,i)=>{const [left,top,right,bottom]=args.slice(4+i*4,8+i*4).map(Number);return {left,top,right,bottom};}));}
                catch{signal?.throwIfAborted();await local().then(state=>{if(!state.localReady)throw Error(state.localReason||"Scans disabled.");});}
              }
              return monitor.withFallbackCount(()=>nativeFallback(args,signal,beforeMove));
            }
            return nativeFallback(args,signal,beforeMove);
          },
          onProgress(event){
            if(event.type==="moving"){monitor.setScanZone(null);status="Panning and zooming to "+event.label+" ("+(frames.length+1)+"/"+sweepZones+")";}
            else if(event.type==="analyzing"){monitor.setScanZone(event.zone);status="Counting "+event.label+" ("+(frames.length+1)+"/"+sweepZones+")";}
            else if(event.type==="frame"){
              frames.push({id:++serial,label:event.label,count:event.count,preview:event.preview,left:event.left,right:event.right,screenMasks:event.screenMasks,time:new Date().toISOString()});
              status=event.label+" counted";
            }else if(event.type==="returning"){monitor.setScanZone(null);status="Returning camera to safe preset";}
          }
        });
        shutdown.signal.removeEventListener("abort",stop);
        activeController=null;scanning=false;monitor.setScan(null);
        if(result.ok){
          sweepState="complete";
          total=result.counts.reduce((sum,c)=>sum+c.count,0);completedAt=new Date().toISOString();status="Scan complete";
          previewState="Completed scan · confirmed by FloBama OS.";
        }else{
          await disarm(result.reason);
          sweepState="interrupted";status="Scan canceled";reason=result.reason;previewState="Interrupted scan · displayed frames are partial and were not saved as a total.";
        }
      }
    }catch(error){
      if(generation!==connectionGeneration||reconnecting||updating)continue;
      connected=false;ready=false;status="Connection unavailable";
      if(scanning&&!activeController){scanning=false;sweepState="interrupted";monitor.setScan(null);}
      reason=recordConnectionError(error);
    }
    if(!shutdown.signal.aborted)await delay(1800,undefined,{signal:shutdown.signal}).catch(()=>{});
  }
}finally{
  monitoringTimers.forEach(clearInterval);monitor.close();
  await disarm("Client stopped.");
  await ui.close();
}
