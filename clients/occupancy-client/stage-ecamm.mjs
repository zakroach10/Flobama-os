import { sameMacEcammHost } from "./stage-director.mjs";
import { setTimeout as delay } from "node:timers/promises";

const idleLabel=/^(start (recording|record|streaming|stream|broadcast|broadcasting|live streaming)|go live|record)$/i;
const idlePreview=(info)=>info?.previewMode===true && idleLabel.test(String(info.buttonLabel).trim()) && !/resume/i.test(info.pauseButtonLabel??"");

export function stageEcamm({runnerPort,loadClient,fetcher=fetch,sleep=delay}) {
  async function read() {
    const port=runnerPort();
    if(!Number.isInteger(port)||port<1||port>65535) throw Error("Invalid Local Runner port");
    const r=await fetcher(`http://127.0.0.1:${port}/api/ecamm/status`,{redirect:"error",signal:AbortSignal.timeout(900)});
    if(!r.ok) throw Error("Local Runner unavailable");
    return (await r.json()).ecamm;
  }
  async function take({state,from,scene,permit}) {
    const host=sameMacEcammHost(state.host);
    if(!host||typeof state.uuid!=="string"||!state.uuid) throw Error("Ecamm is not local");
    const {createEcammClient}=await loadClient();
    // Same existing Ecamm identity, only the read and setScene operations.
    // Never follow a redirect or accept an address from the browser.
    const request=async(endpoint,params)=>{
      if (!["getInfo","setScene"].includes(endpoint)) throw Error("Endpoint not allowed");
      const url=new URL(`http://${host}/${endpoint}`);
      if (endpoint==="setScene") {
        if(!permit()||params?.id!==scene) throw Error("Take cancelled");
        url.searchParams.set("id",scene);
      }
      const response=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(1200),headers:{
        "User-Agent":"FloBama OS/1.0","EcammLive-ClientName":"FloBama OS",
        "EcammLive-UUID":state.uuid,"EcammLive-DeviceName":"Local Runner",
      }});
      if(!response.ok) throw Error("Ecamm request rejected");
      return response;
    };
    const ecamm=createEcammClient({get:async(ep,p)=>(await request(ep,p)).json(),set:async(ep,p)=>{
      if((await (await request(ep,p)).text()).trim()!=="Done") throw Error("Ecamm did not acknowledge");
    }});
    const before=await ecamm.getInfo();
    if(!idlePreview(before)||before.currentSceneId!==from||!permit()) throw Error("Ecamm state changed");
    await ecamm.setScene(scene);
    await sleep(550);
    const after=await ecamm.getInfo();
    if(!idlePreview(after)||after.currentSceneId!==scene) throw Error("Scene switch unconfirmed");
  }
  return {read,take};
}
