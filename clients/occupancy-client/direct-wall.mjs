import { setTimeout as delay } from "node:timers/promises";

// Direct output uses only the already paired Runner on this Mac. A reachable
// OBS WebSocket is deliberately not a prerequisite.
export async function directWallPlayerPort(setup,fetcher=fetch,{startup=false}={}){
  const port=Number(setup?.bindPort);
  if(!setup?.paired||!Number.isInteger(port)||port<1||port>65535)return null;
  const base="http://127.0.0.1:"+port;
  try {
    const opts={redirect:"error",signal:AbortSignal.timeout(2400),cache:"no-store"};
    const status=await fetcher(base+"/status",opts);
    if(!status.ok)return null;
    const data=await status.json();
    if(data.ok!==true||typeof data.connected!=="boolean"||typeof data.obsConnected!=="boolean"||data.wallUrl!==base+"/wall")return null;
    if(startup&&(data.obsConnected||data.ecamm?.connected||data.performanceMode!=="normal"))return null;
    const wall=await fetcher(base+"/wall",{...opts,method:"HEAD"});
    return wall.ok&&wall.headers.get("content-type")?.startsWith("text/html")?port:null;
  }catch{return null;}
}

// Only used after this Mac's dedicated-output opt-in and a fresh staff grant.
// Never replace a legacy service; the managed launcher owns process checks.
export async function prepareAutomaticWall({readSetup,start,authorized,probe=directWallPlayerPort,sleep=delay,now=Date.now}){
  const locked={ok:false,message:"Your desktop authorization changed."};
  if(!authorized())return locked;
  const setup=await readSetup();
  if(!setup?.paired)return {ok:false,message:"3DTV startup skipped: pair this Mac's Local Runner first."};
  if(!authorized())return locked;
  const result=await start();
  if(!authorized())return locked;
  if(!result.ok)return result;
  const deadline=now()+10000;
  // A reused Runner was already listening. Do not retry past a show interlock.
  do {
    if(!authorized())return locked;
    const port=await probe(setup,fetch,{startup:true});
    if(!authorized())return locked;
    if(port)return {ok:true,port};
    if(!result.starting||now()>=deadline)break;
    await sleep(400);
  }while(now()<deadline);
  return {ok:false,message:"3DTV startup skipped: the Runner player was not ready, OBS/Ecamm is connected, or performance mode is active."};
}
