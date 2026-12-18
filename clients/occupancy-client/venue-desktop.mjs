export const CLOUD_MODULES=Object.freeze({
  wall:"/screens",server:"/server",stationWall:"/server/wall",upload:"/server/upload",cameras:"/cameras",
  production:"/production",events:"/server/events",timer:"/server/timer",message:"/server/message",
  performances:"/server/performances",specials:"/server/specials",birthday:"/server/birthday",
  food:"/server/food-challenge",youtube:"/server/youtube",active:"/server/active",admin:"/settings"
});
export function occupancyEnabled(raw){
  return /^[A-Za-z0-9_-]{43}$/.test(raw.token??"")&&raw.occupancyEnabled!==false;
}
/** Cache telemetry only: never forward raw Runner errors, URLs, paths or credentials. */
export function describeRunnerCache(value){
  const metric=k=>Number.isSafeInteger(value?.[k])&&value[k]>=0?value[k]:null;
  const bytes=metric("cacheBytes"),limit=metric("cacheLimitBytes"),ready=metric("assetsReady"),pending=metric("assetsPending");
  if([bytes,limit,ready,pending].some(v=>v===null))return null;
  const active=value.downloads&&typeof value.downloads==="object"&&!Array.isArray(value.downloads)?Object.values(value.downloads):[];
  let received=0,total=0,known=0;
  for(const download of active){
    if(Number.isSafeInteger(download?.received)&&download.received>=0&&Number.isSafeInteger(download?.total)&&download.total>0&&download.received<=download.total){
      received+=download.received;total+=download.total;known++;
    }
  }
  return {bytes,limit,ready,pending,active:active.length,progress:active.length&&known===active.length?Math.floor(100*received/total):null};
}
export async function readRunnerStatus(port,fetcher=fetch){
  const offline={reachable:false,connected:false,obsConnected:false,ecammConnected:false,programScene:null,cache:null};
  if(!Number.isInteger(port)||port<1||port>65535)return offline;
  try{
    const response=await fetcher("http://127.0.0.1:"+port+"/status",{redirect:"error",signal:AbortSignal.timeout(1500)});
    if(!response.ok)return offline;
    const value=await response.json();
    if(typeof value.connected!=="boolean"||typeof value.obsConnected!=="boolean")return offline;
    return {reachable:true,connected:value.connected,obsConnected:value.obsConnected,
      ecammConnected:value.ecamm?.connected===true,programScene:typeof value.programScene==="string"?value.programScene.slice(0,160):null,cache:describeRunnerCache(value)};
  }catch{return offline;}
}
