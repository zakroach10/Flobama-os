import { createHash } from "node:crypto";
/** Read the actual runner's advertised schedule, not a fabricated or captured OBS program feed. */
export function describeQueue(value,now=Date.now()){
  if(!value||!Array.isArray(value.items))return null;
  const mode=typeof value.mode==="string"?value.mode:"idle";
  const items=value.items.slice(0,120).map((item,index)=>{
    const asset=typeof item.url==="string"&&/^\/media\/[A-Za-z0-9._-]{1,120}$/.test(item.url)?item.url.slice(7):null;
    const kind=item.mediaKind==="image"?"image":item.mediaKind==="video"?"video":item.mediaKind==="youtube"?"youtube":item.kind==="obs"?"obs":"media";
    return {index,slotId:typeof item.id==="string"?item.id.slice(0,120):null,kind,title:typeof item.obsSceneName==="string"&&item.obsSceneName.trim()?item.obsSceneName.slice(0,100):kind==="image"?"Cached graphic":kind==="video"?"Cached video":kind==="youtube"?"YouTube":kind==="obs"?"OBS scene":"Media slot",
      duration:Math.max(1,Math.min(86400,Number(item.durationSeconds)||1)),
      ready:kind==="obs"||kind==="youtube"||Boolean(asset),
      delivery:kind==="youtube"?"stream":kind==="obs"?"scene":asset?"local":"pending",
      monitorAsset:asset,previewAsset:kind==="image"?asset:null,previewKey:kind==="image"&&asset?createHash("sha256").update(asset).digest("hex").slice(0,16):null};
  });
  const start=Date.parse(value.startedAt);
  let current=null,remaining=null,monitorOffset=null;
  if(mode==="scene"&&items.length)current=0;
  if(mode==="playlist"&&items.length&&Number.isFinite(start)){
    const total=items.reduce((n,item)=>n+item.duration,0);
    let elapsed=Math.max(0,(now-start)/1000)%total;
    for(const item of items){if(elapsed<item.duration){current=item.index;remaining=Math.ceil(item.duration-elapsed);monitorOffset=items.length===1?Math.max(0,(now-start)/1000):elapsed;break;}elapsed-=item.duration;}
  }
  const item=items[current];
  const monitor=item?.monitorAsset&&item.kind==="video"
    ?{id:createHash("sha256").update(JSON.stringify([value.mode,value.revision,value.startedAt,item.index,item.monitorAsset])).digest("hex").slice(0,24),
       asset:item.monitorAsset, clockKey:createHash("sha256").update(item.monitorAsset).digest("hex").slice(0,32),
       loop:mode==="scene"||items.length===1,offset:monitorOffset}
    :null;
  // Performance and special cloud takeovers must not be presented as ordinary ad rotation.
  return {mode,playlistId:typeof value.playlistId==="string"?value.playlistId.slice(0,120):null,items,current,remaining,monitor,at:now};
}
export async function readWallQueue(port,fetcher=fetch){
  if(!Number.isInteger(port)||port<1||port>65535)return null;
  try{
    const r=await fetcher("http://127.0.0.1:"+port+"/api/playback",{redirect:"error",signal:AbortSignal.timeout(2000)});
    if(!r.ok)return null;
    return describeQueue(await r.json());
  }catch{return null;}
}
export async function readWallImage(port,asset,fetcher=fetch){
  if(!Number.isInteger(port)||port<1||port>65535||typeof asset!=="string"||!/^[a-zA-Z0-9._-]{1,120}$/.test(asset)||asset==="."||asset==="..")return null;
  try{
    const response=await fetcher("http://127.0.0.1:"+port+"/media/"+asset,{redirect:"error",signal:AbortSignal.timeout(4000)});
    const type=response.headers.get("content-type")?.split(";")[0];
    const max=4*1024*1024;
    if(!response.ok||!response.body||!["image/jpeg","image/png","image/webp","image/gif"].includes(type)||Number(response.headers.get("content-length"))>max)return null;
    const reader=response.body.getReader();let size=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)return null;chunks.push(Buffer.from(value));}}
    finally{await reader.cancel().catch(()=>{});}
    return {type,bytes:Buffer.concat(chunks,size)};
  }catch{return null;}
}

const videoTypes=new Set(["video/mp4","video/quicktime","video/webm"]);
export async function openWallMonitorVideo(port,asset,range,signal,fetcher=fetch){
  if(!Number.isInteger(port)||port<1||port>65535||typeof asset!=="string"||
     !/^[A-Za-z0-9._-]{1,120}$/.test(asset)||asset==="."||asset===".."||
     (range!=null&&(typeof range!=="string"||!/^bytes=[0-9]{1,15}-[0-9]{0,15}$/.test(range))))return null;
  // Browser seeking uses a bounded single range. The header deadline is
  // cleared once attached so an ordinary video can keep streaming.
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)return null;
  signal?.addEventListener("abort",abort,{once:true});
  const timeout=setTimeout(abort,3500);
  try{
    const response=await fetcher("http://127.0.0.1:"+port+"/media/"+asset,
      {method:"GET",redirect:"error",cache:"no-store",signal:controller.signal,headers:range?{range}:{}});
    const type=response.headers.get("content-type")?.split(";")[0];
    if(![200,206].includes(response.status)||!videoTypes.has(type)||!response.body){
      await response.body?.cancel().catch(()=>{});return null;
    }
    const headers={"Content-Type":type,"Accept-Ranges":"bytes"};
    for(const name of ["content-length","content-range"]){
      const value=response.headers.get(name);
      if(value)headers[name]=value;
    }
    return {body:response.body,status:response.status,headers};
  }catch{return null;}
  finally{clearTimeout(timeout)}
}
