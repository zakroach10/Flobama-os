import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { expect,it,vi } from "vitest";

const html=readFileSync("clients/occupancy-client/local-ui.html","utf8");
const js=readFileSync("clients/occupancy-client/stage-ui.js","utf8");
const wait=()=>new Promise(r=>setTimeout(r,12));

it("doesn't preview or cut until the operator explicitly confirms rehearsal and the scene pair",async()=>{
  const dom=new JSDOM(html,{runScripts:"outside-only",pretendToBeVisual:true,url:"http://127.0.0.1:4173/local/"});
  const w=dom.window;
  const $=<T extends HTMLElement>(id:string)=>w.document.getElementById(id) as T;
  const button=(id:string)=>$<HTMLButtonElement>(id);
  const actions:Record<string,unknown>[]=[];
  w.fetch=vi.fn(async (path,init)=>{
    if(path==="stage-state")return Response.json({feeds:[{frameId:10,status:"ready"},{frameId:11,status:"ready"}]});
    const data=JSON.parse(init.body);actions.push(data);
    if(data.action==="stageScenes")return Response.json({ok:true,current:"A",scenes:[{id:"A",label:"Stage wide"},{id:"B",label:"Tight"}]});
    return Response.json({ok:true,message:"Done"});
  }) as typeof w.fetch;
  try{
    $("stagePanel").hidden=false;
    w.eval(js);button("stageStart").click();await wait();
    expect(actions).toEqual([]);
    expect(button("stageTake1").disabled).toBe(true);
    $<HTMLInputElement>("stageOffAir").checked=true;
    $<HTMLInputElement>("stageSource0").value="NDI camera A";
    $<HTMLInputElement>("stageSource1").value="NDI camera B";
    button("stageStart").click();await wait();
    button("stageReadScenes").click();await wait();
    $<HTMLSelectElement>("stageScene0").value="A";
    $<HTMLSelectElement>("stageScene1").value="B";
    expect(button("stageTake1").disabled).toBe(true);
    const confirmed=$<HTMLInputElement>("stageMapping");
    confirmed.checked=true;confirmed.dispatchEvent(new w.Event("change"));
    expect(button("stageTake1").disabled).toBe(false);
    button("stageTake1").click();await wait();
    expect(actions).toEqual([
      {action:"stageStart",sources:["NDI camera A","NDI camera B"],confirmation:"OFF_AIR_REHEARSAL"},
      {action:"stageScenes"},
      {action:"stageTake",index:1,mapping:["A","B"],confirmation:"OFF_AIR_SCENE_MAPPING"},
    ]);
    button("stageStop").click();await wait();
    expect(actions.at(-1)).toEqual({action:"stageStop"});
    expect(button("stageTake1").disabled).toBe(true);
  }finally{w.close();}
});

it("lists local NDI sources without an Ecamm or off-air check for passive discovery",async()=>{
  const dom=new JSDOM(html,{runScripts:"outside-only",pretendToBeVisual:true,url:"http://127.0.0.1:4173/local/"});
  const w=dom.window;
  const $=<T extends HTMLElement>(id:string)=>w.document.getElementById(id) as T;
  const calls:unknown[]=[];
  w.fetch=vi.fn(async (_path,init)=>{
    calls.push(JSON.parse(init.body));return Response.json({ok:true,sources:["West PTZ","East PTZ"],message:"Found 2 local NDI feeds."});
  }) as typeof w.fetch;
  try{
    w.eval(js);
    $<HTMLButtonElement>("stageDiscover").click();await wait();
    expect(calls).toEqual([{action:"stageDiscover"}]);
    const west=$<HTMLSelectElement>("stageChoice0"),east=$<HTMLSelectElement>("stageChoice1");
    expect([...west.options].map(o=>o.value)).toEqual(["","West PTZ","East PTZ"]);
    west.value="West PTZ";west.dispatchEvent(new w.Event("change"));
    east.value="West PTZ";east.dispatchEvent(new w.Event("change"));
    expect($<HTMLInputElement>("stageSource1").value).toBe("");
    east.value="East PTZ";east.dispatchEvent(new w.Event("change"));
    expect($<HTMLInputElement>("stageSource0").value).toBe("West PTZ");
    expect($<HTMLInputElement>("stageSource1").value).toBe("East PTZ");
    $<HTMLButtonElement>("stageStart").click();await wait();
    expect(calls).toHaveLength(1);
  }finally{w.close();}
});

it("checks network access in the foreground Mac window and does not discover after policy denial",async()=>{
  const dom=new JSDOM(html,{runScripts:"outside-only",pretendToBeVisual:true,url:"http://127.0.0.1:4173/local/"});
  const w=dom.window;
  const calls:string[]=[];
  let state="not-allowed";
  Object.assign(w,{webkit:{messageHandlers:{stageLocalNetwork:{postMessage:async(body:string)=>{calls.push(body);return {state};}}}}});
  w.fetch=vi.fn(async (_path,init)=>{
    calls.push(JSON.parse(init.body).action);return Response.json({ok:true,sources:["Stage Left"],message:"Found a feed."});
  }) as typeof w.fetch;
  try{
    w.eval(js);
    const button=w.document.getElementById("stageDiscover") as HTMLButtonElement;
    button.click();await wait();
    expect(calls).toEqual(["check"]);
    expect(w.document.getElementById("stageStatus")?.textContent).toContain("hasn’t allowed");
    state="ready";button.click();await wait();
    expect(calls).toEqual(["check","check","stageDiscover"]);
  }finally{w.close();}
});
