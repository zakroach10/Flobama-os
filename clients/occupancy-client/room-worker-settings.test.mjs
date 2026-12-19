import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { mkdir,mkdtemp,writeFile,readFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { roomWorkerProcesses,roomWorkerSettings } from "./room-worker-settings.mjs";

const camera="Stage NDI booth";
test("only recognizes the exact paired worker and its launcher under this user's staged versions",()=>{
 const node="/local/node",configPath="/home/Local Config/room-view-pilot.config.json",bundles="/app/room-worker-bundles";
 const rows=[
  "1 0 501 "+node+" "+bundles+"/0.6.16/index.mjs "+configPath,
  "123 122 501 "+node+" "+bundles+"/0.6.16/index.mjs "+configPath,
  "122 1 501 /bin/bash "+bundles+"/0.6.16/room-setup/Start-Room-View.command",
  "222 221 502 "+node+" "+bundles+"/0.6.16/index.mjs "+configPath,
  "333 332 501 "+node+" "+bundles+"/0.6.16/index.mjs /different/config.json",
  "999 1 501 "+node+" /app/runner-bundles/0.6.17/index.mjs "+configPath,
  "555 1 501 /bin/bash /tmp/Start-Room-View.command",
 ];
 const p=roomWorkerProcesses(rows.join("\n"),{uid:501,node,configPath,bundles});
 assert.deepEqual(p.children.map(x=>[x.pid,x.version]),[[123,"0.6.16"]]);
 assert.deepEqual(p.parents.map(x=>x.pid),[122]);
});

async function fixture(t,{prepareFails=false,changesDuringPrep=false,pairing=true}={}){
 const root=await mkdtemp(join(tmpdir(),"flo-room-settings-"));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const support=join(root,"Library","Application Support","FloBama Mac Camera");
 const app=join(root,"desktop"), bundles=join(app,"room-worker-bundles");
 const launcher=join(bundles,"0.6.17","room-setup","Start-Room-View.command");
 const configPath=join(support,"room-view-pilot.config.json");
 const node=join(root,"node");
 await mkdir(support,{recursive:true});await mkdir(join(bundles,"0.6.17","room-setup"),{recursive:true});
 await writeFile(launcher,"");await writeFile(node,"");await writeFile(join(app,"node-path"),node);
 if(pairing)await writeFile(configPath,JSON.stringify({apiBase:"https://admin.flobamadowntown.com",token:"dummy"}));
 await writeFile(join(support,"external-control-disabled"),"manual");
 let version="0.6.16",pid=100,changed=false,pending=null,
     clock=Date.parse("2026-12-19T22:00:00Z");
 const calls=[];
 async function health(){
   await writeFile(join(support,"status.json"),JSON.stringify({processId:pid,syncOk:true,roomReady:true,updatedAt:new Date(clock).toISOString(),ndiSources:[{name:camera,urlAddress:"ignore-me"}]}));
 }
 await health();
 const manager=roomWorkerSettings({
   configDir:app,current:"0.6.17",home:root,now:()=>clock,
   wait:async dt=>{clock+=dt;if(pending){await pending;pending=null;}},
   shell:async(exe,args)=>{
     if(exe==="/bin/ps")return {stdout:pid?`${pid} 99 ${process.getuid()} ${node} ${bundles}/${version}/index.mjs ${configPath}\n`:""};
     calls.push(["prepare",args]);if(prepareFails)throw Error("fixture");
     if(changesDuringPrep&&!changed){pid=133;changed=true;}
     return {stdout:""};
   },
   kill(p,s){calls.push(["kill",p,s]);pid=0;},
   start(exe,args,options){
     calls.push(["start",args,options.detached]);
     const child=new EventEmitter();child.unref=()=>{};child.stdin=new EventEmitter();
     child.stdin.end=value=>{calls.push(["source",value]);version="0.6.17";pid=101;pending=health();};
     return child;
   },
 });
 return {manager,calls,support};
}

test("prepares the new version before stopping only the verified worker, and preserves the block",async t=>{
 const {manager,calls,support}=await fixture(t);
 const before=await manager.status();
 assert.equal(before.running,"0.6.16");assert.equal(before.installed,"0.6.17");assert.deepEqual(before.names,[camera]);
 assert.equal((await manager.replace({source:camera,authorized:()=>true})).ok,true);
 assert.deepEqual(calls.map(c=>c[0]),["prepare","kill","start","source"]);
 assert.deepEqual(calls[1],["kill",100,"SIGTERM"]);
 assert.equal((await manager.status()).online,true);
 assert.equal(await readFile(join(support,"external-control-disabled"),"utf8"),"manual");
});

test("preparation error, unknown source, missing pairing or changed process cannot stop anything",async t=>{
 for(const option of [{prepareFails:true},{changesDuringPrep:true},{pairing:false}]){
   const {manager,calls}=await fixture(t,option);
   assert.equal((await manager.replace({source:camera,authorized:()=>true})).ok,false);
   assert.equal(calls.some(c=>c[0]==="kill"||c[0]==="start"),false);
 }
 const {manager,calls}=await fixture(t);
 assert.equal((await manager.replace({source:"arbitrary\ncommand",authorized:()=>true})).ok,false);
 assert.equal((await manager.replace({source:camera,authorized:()=>false})).ok,false);
 assert.deepEqual(calls,[]);
});
