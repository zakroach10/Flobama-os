import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { createManagedRunner } from "./managed-runner.mjs";

function harness(options={}){
  const calls={launches:[],checks:[],stops:0};
  let ready=false;
  const child=new EventEmitter();
  child.kill=()=>{calls.stops++;};
  child.unref=()=>{calls.unref=true;};
  const manager=createManagedRunner({
    entry:"/fake bundled engine/index.mjs",logFile:"/fake private log",configPath:"/existing private pairing.json",
    readSetup:async()=>({paired:true,bindHost:"127.0.0.1",bindPort:4213}),
    status:async port=>({reachable:port===4213&&ready}),existing:async()=>false,
    portInUse:async port=>{calls.checks.push(port);return false;},
    fileAccess:async()=>{},openLog:async()=>({fd:11,close:async()=>{calls.closed=true;}}),
    spawnProcess:(...args)=>{calls.launches.push(args);queueMicrotask(()=>child.emit("spawn"));return child;},
    sleep:async()=>{ready=true;},
    ...options,
  });
  return {manager,child,calls};
}

test("one admin-confirmed start invokes the bundled Node engine with unchanged pairing",async()=>{
  const {manager,calls}=harness();
  const result=await manager.start({authorized:()=>true,defaultPort:4174});
  assert.equal(result.ok,true);
  assert.match(result.message,/built-in.*ready/i);
  assert.deepEqual(calls.checks,[4213,4174,4173]);
  assert.deepEqual(calls.launches,[[process.execPath,["/fake bundled engine/index.mjs","/existing private pairing.json"],{
    detached:true,stdio:["ignore",11,11],shell:false,
  }]]);
  assert.ok(calls.unref&&calls.closed);
  const second=await manager.start({authorized:()=>true});
  assert.equal(second.ok,true);
  assert.match(second.message,/already running/);
  assert.equal(calls.launches.length,1);
  assert.equal(calls.stops,0);
});

test("unpaired, exposed, occupied, legacy and unauthorized configurations never spawn",async()=>{
  for(const [assertion,stubs] of [
    [/pair this mac/i,{readSetup:async()=>({paired:false,bindHost:"127.0.0.1",bindPort:4213})}],
    [/127\.0\.0\.1/,{readSetup:async()=>({paired:true,bindHost:"0.0.0.0",bindPort:4213})}],
    [/using this mac/i,{portInUse:async port=>port===4173}],
    [/using this mac/i,{existing:async()=>true}],
    [/could not check/i,{existing:async()=>{throw Error("unknown service state");}}],
    [/authorization changed/i,{}],
  ]){
    const {manager,calls}=harness(stubs);
    let probes=0;
    const result=await manager.start({authorized:()=>!assertion.source.includes("authorization")||++probes===1});
    assert.equal(result.ok,false);
    assert.match(result.message,assertion);
    assert.equal(calls.launches.length,0);
    assert.equal(calls.stops,0);
  }
});

test("waiting for a Runner readiness response prevents another start before the port opens",async()=>{
  let resume;
  const {manager,calls,child}=harness({status:async()=>({reachable:false}),sleep:()=>new Promise(resolve=>{resume=resolve;})});
  const launched=manager.start({authorized:()=>true});
  await new Promise(resolve=>setImmediate(resolve));
  const duplicate=await manager.start({authorized:()=>true});
  assert.equal(duplicate.ok,false);
  assert.match(duplicate.message,/already starting/);
  assert.equal(calls.launches.length,1);
  child.emit("exit",77);
  resume();
  const outcome=await launched;
  assert.equal(outcome.ok,false);
  assert.match(outcome.message,/needs a new pairing code/);
  assert.equal(calls.stops,0);
});

test("auto-start launches the same paired Runner in direct-playback-only mode",async()=>{
 const {manager,calls}=harness();
 assert.equal((await manager.start({authorized:()=>true,directOnly:true})).ok,true);
 assert.equal(calls.launches.length,1);
 assert.deepEqual(calls.launches[0][1],["/fake bundled engine/index.mjs","/existing private pairing.json","--direct-wall-only"]);
 assert.equal(calls.stops,0);
});
