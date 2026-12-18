import { networkInterfaces } from "node:os";
export function localEcammIdle(state, now=Date.now()) {
  const elapsed=now-Date.parse(state?.lastSuccessAt);
  const label=String(state?.info?.buttonLabel||"").trim().toLowerCase();
  return state?.connected===true && !state.lastError && elapsed>=-1000 && elapsed<=4000 &&
    state.broadcast?.active===false && state.broadcast?.kind==="idle" &&
    /^(start (recording|record|streaming|stream|broadcast|broadcasting|live streaming)|go live|record)$/.test(label) &&
    !/resume/i.test(state.info?.pauseButtonLabel||"") && typeof state.uuid==="string" && state.uuid.length>0;
}

const FRAME_AGE = 1400;
const HOLD = 850;
const point = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

export function acquirePerformer(detections, click, at) {
  if (!point(click)) return null;
  const [first, second] = detections.filter(point).sort((a,b)=>distance(a,click)-distance(b,click));
  if (!first || distance(first,click) > .11 || second && distance(second,click)-distance(first,click)<.035) return null;
  return {status:"locked", target:{x:first.x,y:first.y}, lastSeen:at};
}

export function followPerformer(lock, detections, at) {
  if (!lock || lock.status==="lost" || at <= lock.lastSeen) return lock;
  if (at-lock.lastSeen>HOLD) return {...lock,status:"lost"};
  if(lock.ambiguous)return lock;
  const nearby=detections.filter(p=>point(p)&&distance(p,lock.target)<.12)
    .sort((a,b)=>distance(a,lock.target)-distance(b,lock.target));
  const [first,second]=nearby;
  if (second) return {...lock,status:"holding",ambiguous:true};
  if (!first) return {...lock,status:"holding"};
  const target={x:lock.target.x*.28+first.x*.72,y:lock.target.y*.28+first.y*.72};
  return {status:"locked",target,lastSeen:at};
}

const sceneId = (id) => typeof id==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
export function sameMacEcammHost(host, interfaces) {
  if (typeof host !== "string") return null;
  const m=host.match(/^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/);
  if (!m || Number(m[2])<1 || Number(m[2])>65535) return null;
  if(m[1]==="127.0.0.1")return host;
  try{
    const local=Object.values(interfaces??networkInterfaces()).flat().some(i=>i?.family==="IPv4"&&i.address===m[1]);
    return local?host:null;
  }catch{return null;}
}
export function ecammRehearsalReady(s, at=Date.now()) {
  return localEcammIdle(s,at) && s?.info?.previewMode===true && Boolean(sameMacEcammHost(s.host));
}

export function createStageDirector({nativePath,startNative,authorized,readEcamm,takeEcamm,now=Date.now}) {
  let rigs=[], workers=[], lease=0, owner=null, sequence=0, busy=false;
  const stop=()=>{
    for(const worker of workers) worker.stop();
    rigs=[];workers=[];lease=0;owner=null;
  };
  const stillOpen=()=>Boolean(owner)&&authorized()===owner&&lease>now();
  const expire=()=>{ if (owner&&!stillOpen()) stop(); };
  const fresh=(r)=>r?.frame?.at!=null&&now()-r.frame.at<=FRAME_AGE;
  const validRig=(r)=>r && fresh(r);
  const fail=(message)=>({ok:false,message});
  function start(input) {
    const user=authorized();
    if (!user || busy) return fail("Sign in on the booth Mac or finish the current Take.");
    if (!Array.isArray(input.sources)||input.sources.length!==2) return fail("Choose the two stage NDI cameras.");
    const sources=input.sources.map(n=>typeof n==="string"?n.trim():"");
    if(sources.some(n=>!n||n.length>200||/[\x00-\x1f\x7f]/.test(n)) ||
       sources[0].toLowerCase()===sources[1].toLowerCase()) return fail("Use two distinct exact NDI source names.");
    stop(); owner=user; lease=now()+5500;
    rigs=sources.map(source=>({source,frame:null,previous:null,lock:null,status:"Waiting for camera…"}));
    const sessionRigs=rigs;
    try {
      for(const rig of rigs) workers.push(startNative({nativePath,source:rig.source,fps:5,
        onFrame(frame) {
          const at=frame.capturedAtMs,t=now();
          if (rigs!==sessionRigs||!stillOpen()||!Number.isSafeInteger(at)||at>t+200||at<t-FRAME_AGE||at<=(rig.frame?.at??0)) return;
          rig.previous=rig.frame;
          rig.frame={id:++sequence,at,preview:frame.preview};
          rig.status="Preview ready";
          rig.lock=followPerformer(rig.lock,frame.preview.detections,at);
        },
        onExit() {
          if(rigs!==sessionRigs) return;
          rig.frame=null;rig.previous=null;rig.lock=null;rig.status="Camera feed disconnected. Stop and restart preview.";
        }
      }));
    } catch { stop(); return fail("The local NDI preview helper could not start."); }
    return {ok:true,message:"Listening for two NDI feeds on this Mac."};
  }
  function ping() {
    expire();
    if (!owner) return [];
    lease=now()+5500;
    return rigs.map(r=>({
      source:r.source,status:fresh(r)?r.status:r.frame?"Camera feed stale":r.status,
      frameId:fresh(r)?r.frame.id:null,
      lock:fresh(r)?r.lock:null,
    }));
  }
  function frame(id) { expire();return rigs.find(r=>r.frame?.id===id&&fresh(r))?.frame.preview??null; }
  function lock(input) {
    expire();
    const rig=rigs[input.index];
    const tapped=[rig?.frame,rig?.previous].find(f=>f&&f.id===input.frameId&&now()-f.at<600);
    if(!validRig(rig)||!tapped) return fail("The image changed. Tap the performer on the current frame.");
    let tracked=acquirePerformer(tapped.preview.detections,input,tapped.at);
    if(tracked&&tapped!==rig.frame)tracked=followPerformer(tracked,rig.frame.preview.detections,rig.frame.at);
    if(tracked?.status!=="locked") return fail("No isolated performer at that point. Tap the center of their upper body.");
    rig.lock=tracked;
    return {ok:true,message:"Performer locked in preview."};
  }
  async function scenes() {
    try {
      const state=await readEcamm();
      if(!ecammRehearsalReady(state,now())) return fail("Ecamm must be idle in Preview Mode on the booth Mac.");
      return {ok:true,current:state.info.currentSceneId,scenes:(state.lists?.scenes??[])
        .filter(s=>sceneId(s.id)&&typeof s.label==="string").map(({id,label})=>({id,label}))};
    } catch { return fail("Could not read Ecamm from the booth Local Runner."); }
  }
  async function take(input) {
    expire();
    if(busy||input.confirmation!=="OFF_AIR_SCENE_MAPPING"||!stillOpen()) return fail("Confirm the two rehearsal scenes and keep preview open.");
    const index=input.index;
    const mapping=input.mapping;
    if(![0,1].includes(index)||!Array.isArray(mapping)||mapping.length!==2||!mapping.every(sceneId)||mapping[0]===mapping[1]) return fail("Map a different Ecamm rehearsal scene to each camera.");
    const currentRigs=rigs;
    if(!currentRigs.every(fresh)||currentRigs[index].lock&&currentRigs[index].lock.status!=="locked") return fail("Both feeds must be fresh and the selected performer must be in view.");
    busy=true;
    try {
      const state=await readEcamm();
      if(!ecammRehearsalReady(state,now())) return fail("Take blocked: Ecamm isn't idle in Preview Mode.");
      const from=state.info.currentSceneId;
      if(!mapping.includes(from)||!mapping.every(id=>state.lists?.scenes?.some(s=>s.id===id))) return fail("Open one of the mapped scenes in Ecamm first.");
      if(from===mapping[index]) return {ok:true,message:"This scene is already in Ecamm preview."};
      const permit=()=>stillOpen()&&rigs===currentRigs&&currentRigs.every(fresh)
        &&(!currentRigs[index].lock||currentRigs[index].lock.status==="locked");
      if(!permit()) return fail("Camera or operator state changed; Take cancelled.");
      await takeEcamm({state,from,scene:mapping[index],permit});
      return {ok:true,message:"Take confirmed in Ecamm Preview Mode."};
    } catch { return fail("Take was not confirmed. Check Ecamm manually; the command won't retry."); }
    finally { busy=false; }
  }
  return {start,ping,frame,lock,scenes,take,stop,expire};
}
