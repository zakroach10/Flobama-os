import {test} from "node:test";
import assert from "node:assert/strict";
import {directWallPlayerPort} from "./direct-wall.mjs";

const base="http://127.0.0.1:4173";
const settings={paired:true,bindPort:4173};
const healthy={ok:true,connected:false,obsConnected:false,wallUrl:base+"/wall"};
test("direct LED player starts on its paired loopback Runner even with OBS and cloud down",async()=>{
 const calls=[];
 const port=await directWallPlayerPort(settings,async(url,options)=>{
  calls.push([url,options.redirect,options.method]);
  return url.endsWith("/status")?Response.json(healthy):new Response(null,{headers:{"content-type":"text/html; charset=utf-8"}});
 });
 assert.equal(port,4173);
 assert.deepEqual(calls,[[base+"/status","error",undefined],[base+"/wall","error","HEAD"]]);
});
test("direct player rejects unpaired stations, arbitrary URLs, and missing wall HTML",async()=>{
 const noRequest=async()=>assert.fail("a disconnected or invalid machine must not probe a port");
 assert.equal(await directWallPlayerPort({paired:false,bindPort:4173},noRequest),null);
 assert.equal(await directWallPlayerPort({paired:true,bindPort:65536},noRequest),null);
 assert.equal(await directWallPlayerPort(settings,async()=>Response.json({...healthy,wallUrl:"https://example.test/"})),null);
 assert.equal(await directWallPlayerPort(settings,async url=>url.endsWith("/status")?Response.json(healthy):new Response()),null);
 assert.equal(await directWallPlayerPort(settings,async()=>{throw Error("connection refused")}),null);
});
test("automatic 3DTV output only proceeds when Runner reports normal mode and OBS is disconnected",async()=>{
 const probe=state=>async url=>{
  assert.ok(url===base+"/status"||url===base+"/wall");
  if(url.endsWith("/status"))return Response.json(state);
  return new Response(null,{headers:{"content-type":"text/html"}});
 };
 const normal={...healthy,performanceMode:"normal"};
 assert.equal(await directWallPlayerPort(settings,probe(normal),{startup:true}),4173);
 assert.equal(await directWallPlayerPort(settings,probe({...normal,obsConnected:true}),{startup:true}),null);
 assert.equal(await directWallPlayerPort(settings,probe({...normal,performanceMode:"performance"}),{startup:true}),null);
 assert.equal(await directWallPlayerPort(settings,probe(healthy),{startup:true}),null);
});
