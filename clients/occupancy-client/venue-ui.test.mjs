import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";

const source=await readFile(new URL("./venue-ui.js",import.meta.url),"utf8");
function fixture(){
 const nodes=new Map(),calls=[],intervals=[];
 class Node {
  children=[]; dataset={}; flags=new Set(); style={}; textContent="";
  classList={add:(x)=>this.flags.add(x),remove:(x)=>this.flags.delete(x),toggle:()=>{}};
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(){}
  get firstChild(){return this.children[0]}
  get lastChild(){return this.children.at(-1)}
  set id(value){nodes.set(value,this)}
 }
 for(const id of ["venuePanel","venueBody","venueStatus","venueTitle","venueRefresh"])new Node().id=id;
 const actor={modules:["wall","server","timer"]};
 const window={webkit:{messageHandlers:{venueApi:{postMessage:(request)=>new Promise(resolve=>calls.push({request,resolve}))}}}};
 runInNewContext(source,{window,current:{desktop:actor},document:{getElementById:id=>nodes.get(id),createElement:()=>new Node()},
  setInterval:(fn,delay)=>intervals.push({fn,delay}),setTimeout,URL,Date,confirm:()=>true,showPage:()=>{}});
 return {nodes,calls,actor,window,poll:intervals.find(i=>i.delay===8000).fn};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const response=title=>({ok:true,wall:{connected:true,currentlyPlaying:title}});
function find(node,text){
 if(node.textContent===text)return node;
 for(const child of node.children){const found=find(child,text);if(found)return found;}
}
test("quiet refresh leaves controls available and discards its result after an operator command",async()=>{
 const {nodes,calls,window,poll}=fixture();
 window.venueUI.open("wall");
 calls[0].resolve(response("Initial"));await tick();
 poll();poll();assert.equal(calls.length,2,"only one background request");
 assert.equal(nodes.get("venuePanel").flags.has("venue-busy"),false);
 const resume=find(nodes.get("venueBody"),"Activate house playlist");
 assert.ok(resume);
 const command=resume.onclick();
 assert.equal(calls[2].request.operation,"resume");
 assert.equal(nodes.get("venuePanel").flags.has("venue-busy"),true);
 calls[1].resolve(response("Stale"));await tick();
 assert.equal(nodes.get("venueNow").textContent,"Initial");
 calls[2].resolve({ok:true,message:"Ad roll requested"});await tick();
 calls[3].resolve(response("House playlist"));await command;
 assert.equal(nodes.get("venueNow").textContent,"House playlist");
 assert.match(nodes.get("venueStatus").textContent,/Server accepted/);
});
test("a background response does not replace the next tool or repaint after permissions are revoked",async()=>{
 const {nodes,calls,actor,window,poll}=fixture();
 window.venueUI.open("server");calls[0].resolve(response("Original"));await tick();
 poll();window.venueUI.open("timer");
 assert.equal(calls[2].request.module,"timer");
 calls[1].resolve(response("Stale"));await tick();
 assert.equal(nodes.get("venueTitle").textContent,"Timer");
 calls[2].resolve({ok:true,timer:null});await tick();
 poll();
 actor.modules=[];window.venueUI.check(actor);
 calls[3].resolve({ok:true,timer:{active:true,startedAt:new Date().toISOString()}});await tick();
 assert.equal(nodes.get("venuePanel").hidden,true);
 assert.equal(nodes.get("venueBody").children.length,0);
});
