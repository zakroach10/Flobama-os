import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

it("requires an explicit non-mirrored choice and confirmation before opening direct output", async()=>{
 const html=readFileSync("clients/occupancy-client/local-ui.html","utf8");
 const dom=new JSDOM(html,{runScripts:"outside-only",url:"http://127.0.0.1:5001/local/"});
 const w=dom.window;
 const native=vi.fn(async(request:{operation:string;displayId?:string})=>{
  return request.operation==="list"?{ok:true,activeID:"",message:"Player closed",displays:[
   {id:"10",name:"Office display",selectable:true,main:true},
   {id:"20",name:"LED wall",selectable:true,main:false},
   {id:"30",name:"Mirror",selectable:false,main:false}
  ]}:{ok:true,message:"Opened on LED wall"};
 });
 try{
  Object.assign(w,{webkit:{messageHandlers:{directWall:{postMessage:native}}},fetch:()=>new Promise(()=>{})});
  w.eval(w.document.querySelector("script:not([src])")!.textContent!+
    "\ncurrent={desktop:{modules:['wall'],configureRunner:true}}; globalThis.refreshOutputForTest=refreshDirectWall;");
  const out=w as unknown as {refreshOutputForTest:()=>Promise<void>};
  await out.refreshOutputForTest();
  const open=w.document.getElementById("directWallOpen") as HTMLButtonElement;
  const picker=w.document.getElementById("directWallDisplay") as HTMLSelectElement;
  expect(open.disabled).toBe(true);
  expect(picker.querySelector<HTMLOptionElement>('option[value="30"]')?.disabled).toBe(true);
  picker.value="20";picker.dispatchEvent(new w.Event("change"));expect(open.disabled).toBe(false);
  w.confirm=()=>false;open.click();expect(native.mock.calls).toEqual([[{operation:"list"}]]);
  w.confirm=()=>true;open.click();
  await new Promise(resolve=>setTimeout(resolve,20));
  expect(native).toHaveBeenCalledWith({operation:"open",displayId:"20"});
  expect(w.document.getElementById("directWallStatus")?.textContent).toBe("Opened on LED wall");
 }finally{w.close()}
});

it("only enables startup for 3DTV, requires confirmation, and only saves a preference",async()=>{
 const html=readFileSync("clients/occupancy-client/local-ui.html","utf8");
 const dom=new JSDOM(html,{runScripts:"outside-only",url:"http://127.0.0.1:5001/local/"});
 const w=dom.window;
 let enabled=false;
 const native=vi.fn(async(request:{operation:string;displayId?:string})=>{
  if(request.operation==="startupEnable")enabled=true;
  if(request.operation==="startupDisable")enabled=false;
  return {ok:true,activeID:"",startupEnabled:enabled,startupDisplayID:enabled?"20":"",message:"Player closed",displays:[
   {id:"10",name:"Office display",main:true,selectable:true},
   {id:"20",name:"3DTV",selectable:true,startupEligible:true},
  ]};
 });
 try{
  Object.assign(w,{webkit:{messageHandlers:{directWall:{postMessage:native}}},fetch:()=>new Promise(()=>{})});
  w.eval(w.document.querySelector("script:not([src])")!.textContent!+
   "\ncurrent={desktop:{modules:['wall'],configureRunner:true}};globalThis.refreshOutputForTest=refreshDirectWall;");
  await (w as unknown as {refreshOutputForTest:()=>Promise<void>}).refreshOutputForTest();
  const button=w.document.getElementById("directWallStartup") as HTMLButtonElement;
  const picker=w.document.getElementById("directWallDisplay") as HTMLSelectElement;
  picker.value="10";picker.dispatchEvent(new w.Event("change"));expect(button.disabled).toBe(true);
  picker.value="20";picker.dispatchEvent(new w.Event("change"));expect(button.disabled).toBe(false);
  w.confirm=()=>false;button.click();expect(native.mock.calls).toEqual([[{operation:"list"}]]);
  w.confirm=()=>true;button.click();
  await vi.waitFor(()=>expect(button.textContent).toMatch(/Turn off/));
  expect(native).toHaveBeenCalledWith({operation:"startupEnable",displayId:"20"});
  button.click();await vi.waitFor(()=>expect(button.textContent).toMatch(/Open 3DTV/));
  expect(native).toHaveBeenCalledWith({operation:"startupDisable"});
  expect(native.mock.calls.some(([r])=>r.operation==="open")).toBe(false);
 }finally{w.close()}
});
