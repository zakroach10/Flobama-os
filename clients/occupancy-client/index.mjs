import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { localInterlock, createApi, nativeCommand, performScan } from "./lib.mjs";
const here=dirname(fileURLToPath(import.meta.url));
const configFile=resolve(process.argv[2] || `${homedir()}/Library/Application Support/FloBamaOccupancy/config.json`);
const raw=JSON.parse(await readFile(configFile,"utf8"));
const config={
  apiBase:String(raw.apiBase),token:String(raw.token),runnerPort:Number(raw.runnerPort??4173),nativePath:resolve(raw.nativePath||`${here}/native/occupancy-native`),
  interlockPath:resolve(raw.interlockPath||`${dirname(configFile)}/armed.json`),
};
const url=new URL(config.apiBase);
if(url.protocol!=="https:" && !(url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname))) throw new Error("Use an HTTPS FloBama OS URL.");
if(!/^[A-Za-z0-9_-]{43}$/.test(config.token)) throw new Error("Set the independent occupancy client token from FloBama OS.");
const api=createApi(config);
const shutdown=new AbortController();
for (const sig of ["SIGTERM","SIGINT"]) process.on(sig,()=>shutdown.abort(new Error("Client stopped")));
let previous="";
while (!shutdown.signal.aborted) {
  try {
    const state=await api({operation:"poll",...await localInterlock(config)});
    if(state.run) {
      const result=await performScan(state.run,{api,interlock:()=>localInterlock(config),native:nativeCommand(config),signal:shutdown.signal});
      console.log(result.ok?"Wide-shot scan completed":`Scan canceled: ${result.reason}`);
    } else if(state.reason!==previous) { previous=state.reason; console.log(state.reason||"Ready"); }
  } catch(error) { console.error("Occupancy client unavailable; no movement authorized:",error.message); }
  if(!shutdown.signal.aborted) await delay(2000,undefined,{signal:shutdown.signal}).catch(()=>{});
}
