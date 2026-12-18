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
