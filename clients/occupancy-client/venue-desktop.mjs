export const CLOUD_MODULES=Object.freeze({
  wall:"/screens",server:"/server",stationWall:"/server/wall",upload:"/server/upload",cameras:"/cameras",
  production:"/production",events:"/server/events",timer:"/server/timer",message:"/server/message",
  performances:"/server/performances",specials:"/server/specials",birthday:"/server/birthday",
  food:"/server/food-challenge",youtube:"/server/youtube",active:"/server/active",admin:"/settings"
});
export function occupancyEnabled(raw){
  return /^[A-Za-z0-9_-]{43}$/.test(raw.token??"")&&raw.occupancyEnabled!==false;
}
export async function readRunnerStatus(port,fetcher=fetch){
  const offline={reachable:false,connected:false,obsConnected:false,ecammConnected:false,programScene:null};
  if(!Number.isInteger(port)||port<1||port>65535)return offline;
  try{
    const response=await fetcher("http://127.0.0.1:"+port+"/status",{redirect:"error",signal:AbortSignal.timeout(1500)});
    if(!response.ok)return offline;
    const value=await response.json();
    if(typeof value.connected!=="boolean"||typeof value.obsConnected!=="boolean")return offline;
    return {reachable:true,connected:value.connected,obsConnected:value.obsConnected,
      ecammConnected:value.ecamm?.connected===true,programScene:typeof value.programScene==="string"?value.programScene.slice(0,160):null};
  }catch{return offline;}
}
