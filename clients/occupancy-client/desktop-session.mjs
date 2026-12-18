import { randomBytes } from "node:crypto";
import { CLOUD_MODULES } from "./venue-desktop.mjs";
export const DESKTOP_ORIGIN="https://flobama-os.vercel.app";
export function createDesktopAuthorization({fetcher=fetch,now=Date.now}={}){
  let challenge=randomBytes(32).toString("hex");
  let session=null, generation=0;
  const active=()=>session&&session.expiresAt>now()?session.actor:null;
  const clear=()=>{generation++;session=null;challenge=randomBytes(32).toString("hex");};
  async function accept(grant){
    if(typeof grant!=="string"||grant.length<20||grant.length>3000)return false;
    const current=++generation;
    try{
      const response=await fetcher(DESKTOP_ORIGIN+"/api/desktop/validate",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({grant,challenge}),signal:AbortSignal.timeout(10000)});
      if(!response.ok)return false;
      const {actor,expiresAt}=await response.json();
      if(current!==generation||!actor||typeof actor.userId!=="string"||typeof actor.name!=="string"||
        !["admin","manager","viewer","server","interactor"].includes(actor.role)||!Array.isArray(actor.modules)||
        !actor.modules.every(key=>Object.hasOwn(CLOUD_MODULES,key))||
        !["occupancy","configureOccupancy","localSettings","configureRunner","runnerStatus"].every(k=>typeof actor[k]==="boolean")||
        !Number.isSafeInteger(expiresAt)||expiresAt<=now()||expiresAt>now()+125000)return false;
      // Only trust the server-validated response. Never accept account or role from the local UI.
      session={grant,actor:{userId:actor.userId,name:actor.name.slice(0,120),role:actor.role,modules:[...actor.modules],occupancy:actor.occupancy,
        configureOccupancy:actor.configureOccupancy,localSettings:actor.localSettings,configureRunner:actor.configureRunner,runnerStatus:actor.runnerStatus},expiresAt};
      return true;
    }catch{return false}
  }
  return {get challenge(){return challenge},active,accept,clear,proof:()=>active()?{grant:session.grant,challenge}:null};
}
