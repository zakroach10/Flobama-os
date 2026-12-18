import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const entry=process.argv[2];
assert.ok(entry,"Pass the path to the packaged Runner index.mjs");
const root=await mkdtemp(join(tmpdir(),"flobama-smoke-"));
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xn+sAAAAASUVORK5CYII=","base64");
const assetId="f01abade12345678";
let offline=false, assetCalls=0, obsHits=0, cloudHeartbeat=0;
const clock=new Date().toISOString();
const mock=createServer((req,res)=>{
 const json=(value,code=200)=>{res.writeHead(code,{"Content-Type":"application/json"});res.end(JSON.stringify(value));};
 if(offline)return json({error:"offline fixture"},503);
 if (req.url.endsWith("/manifest"))return json({mode:"playlist",revision:"1",startedAt:clock,
   assets:[{id:assetId,mediaType:"image/png",sha256:createHash("sha256").update(png).digest("hex")}],
   items:[{slotId:"fixture",assetId,kind:"media",durationSeconds:300}]});
 if(req.url.endsWith("/download"))return json({url:`http://127.0.0.1:${mock.address().port}/test-ad`});
 if(req.url==="/test-ad"){assetCalls++;res.writeHead(200,{"Content-Type":"image/png"});return res.end(png);}
 if(req.url.endsWith("/heartbeat")){cloudHeartbeat++;return json({commands:{desiredObsScene:"DO NOT CUT",performanceCommands:[{id:"fixture",kind:"play"}],productionCommands:[{id:"fixture",kind:"start_recording"}]}});}
 return json({});
});
const fakeObs=createServer((_,res)=>{obsHits++;res.end();});
fakeObs.on("upgrade",(_,socket)=>{obsHits++;socket.destroy();});
const free=createServer();
await Promise.all([mock,fakeObs,free].map(s=>new Promise(resolve=>s.listen(0,"127.0.0.1",resolve))));
const port=free.address().port;
free.close();
const cfg=join(root,"fixture.json");
await writeFile(cfg,JSON.stringify({apiBase:`http://127.0.0.1:${mock.address().port}`,token:"fixture",deviceId:"fixture",cacheRoot:join(root,"cache"),bindPort:port,obsPort:String(fakeObs.address().port),heartbeatMs:500,menubarEnabled:false}));
let child;
let logs="";
const start=()=>{
 child=spawn(process.execPath,[entry,cfg,"--direct-wall-only"],{env:{...process.env,HOME:root},stdio:["ignore","pipe","pipe"]});
 for(const stream of [child.stdout,child.stderr])stream.on("data",data=>{logs+=data;});
};
async function stop(){if(child&&child.exitCode===null){const done=once(child,"exit");child.kill("SIGTERM");await done;}child=null}
async function waitFor(fn){for(let i=0;i<100;i++){ try{const value=await fn();if(value)return value;}catch{} await delay(100);}throw Error("test Runner not ready: "+logs)}
const get=(route,init)=>fetch(`http://127.0.0.1:${port}${route}`,init);
const check=async()=>{
 await waitFor(async()=>{const r=await get("/api/playback");return (await r.json()).active?.url===`/media/${assetId}`;});
 assert.equal((await get("/wall",{method:"HEAD"})).headers.get("content-type"),"text/html; charset=utf-8");
 assert.deepEqual(Buffer.from(await (await get(`/media/${assetId}`)).arrayBuffer()),png);
 assert.equal((await (await get("/status")).json()).performanceMode,"normal");
 assert.equal((await get("/api/performance/command",{method:"POST"})).status,403);
 assert.equal((await get("/api/ecamm/shortcuts",{method:"POST"})).status,403);
};
try{
 start();await check();await waitFor(()=>cloudHeartbeat>0);
 assert.equal(assetCalls,1);
 await stop();offline=true;start();await check();
 assert.equal(assetCalls,1);
 assert.equal(obsHits,0);
 console.log("PASS: scheduled ad, cached playback after offline restart, no OBS connections, performance and Ecamm writes blocked");
}finally{await stop();mock.close();fakeObs.close();await rm(root,{recursive:true,force:true});}
