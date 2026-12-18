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
    if(startup&&(data.obsConnected||data.performanceMode!=="normal"))return null;
    const wall=await fetcher(base+"/wall",{...opts,method:"HEAD"});
    return wall.ok&&wall.headers.get("content-type")?.startsWith("text/html")?port:null;
  }catch{return null;}
}
