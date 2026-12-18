import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";

const source=await readFile(new URL("./venue-ui.js",import.meta.url),"utf8");
function fixture(confirmAction=()=>true){
 const nodes=new Map(),calls=[],intervals=[];
 class Node {
  children=[]; dataset={}; flags=new Set(); style={}; textContent="";
  classList={add:(x)=>this.flags.add(x),remove:(x)=>this.flags.delete(x),toggle:()=>{}};
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(name,value){this[name]=value}
  getAttribute(name){return this[name]??null}
  removeAttribute(name){delete this[name]}
  querySelector(selector){
   const find=node=>node.className?.split(" ").includes(selector.slice(1))?node:node.children.map(find).find(Boolean);
   return find(this);
  }
  get firstChild(){return this.children[0]}
  get lastChild(){return this.children.at(-1)}
  set id(value){nodes.set(value,this)}
 }
 for(const id of ["venuePanel","venueBody","venueStatus","venueTitle","venueRefresh"])new Node().id=id;
 const actor={modules:["wall","server","timer"]};
 const window={webkit:{messageHandlers:{venueApi:{postMessage:(request)=>new Promise(resolve=>calls.push({request,resolve}))}}}};
 runInNewContext(source,{window,current:{desktop:actor},document:{getElementById:id=>nodes.get(id),createElement:()=>new Node()},
  setInterval:(fn,delay)=>intervals.push({fn,delay}),setTimeout,queueMicrotask,URL,Date,confirm:confirmAction,showPage:()=>{},
  wallCard:()=>new Node(),deliveryLabel:()=> "Local file · ready"});
 return {nodes,calls,actor,window,poll:intervals.find(i=>i.delay===8000).fn};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const response=title=>({ok:true,canTake:true,defaultPlaylistId:"house",scenes:[],wall:{connected:true,currentlyPlaying:title}});
function find(node,text){
 if(node.textContent===text)return node;
 for(const child of node.children){const found=find(child,text);if(found)return found;}
}
test("quiet refresh leaves controls available and discards its result after an operator command",async()=>{
 const {nodes,calls,window,poll}=fixture();
 window.venueUI.open("wall");
 calls[0].resolve(response("Initial"));await tick();
 assert.equal(calls[1].request.operation,"schedule");calls[1].resolve({ok:true,listings:[]});await tick();
 poll();poll();assert.equal(calls.length,3,"only one background request");
 assert.equal(nodes.get("venuePanel").flags.has("venue-busy"),false);
 const resume=find(nodes.get("venueBody"),"Run Ad Roll");
 assert.ok(resume);
 const command=resume.onclick();
 assert.equal(calls[3].request.operation,"resume");
 assert.equal(nodes.get("venuePanel").flags.has("venue-busy"),true);
 calls[2].resolve(response("Stale"));await tick();
 assert.equal(nodes.get("venueNow").textContent,"Configured: Initial");
 calls[3].resolve({ok:true,message:"Ad roll requested"});await tick();
 calls[4].resolve(response("House playlist"));await command;
 assert.equal(nodes.get("venueNow").textContent,"Configured: House playlist");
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

test("preview never sends a command; scheduled Start sends the exact event, artist and scene",async()=>{
 const {nodes,calls,window}=fixture();
 const scene={id:"visual-one",title:"Approved art",kind:"media",artist_id:"artist-one",media_kind:"image",preview_url:"https://example.com/example.png"};
 window.venueUI.open("wall");
 calls[0].resolve({...response("House"),scenes:[scene]});await tick();
 calls[1].resolve({ok:true,timeZone:"America/Chicago",listings:[{eventId:"event-one",title:"Evening show",
  startsAt:"2026-12-18T00:30:00Z",artists:[{artistId:"artist-one",name:"Scheduled artist",sceneIds:[scene.id],defaultSceneId:scene.id}]}]});await tick();
 assert.equal(find(nodes.get("venueBody"),"Interactor"),undefined);
 assert.equal(find(nodes.get("venueBody"),"Pause"),undefined,"unsupported controls should not take up room");
 assert.ok(find(nodes.get("venueBody"),"CONFIGURED CUE · NOT LIVE"));
 find(nodes.get("venueBody"),"Preview").onclick();
 assert.equal(calls.length,2);
 assert.ok(find(nodes.get("venueBody"),"CONFIGURED CUE · NOT LIVE"));
 assert.ok(find(nodes.get("studioInlinePicker"),"Media still. Not a live feed."));
 const started=find(nodes.get("venueBody"),"Start").onclick();
 assert.equal(calls[2].request.operation,"artist");
 assert.equal(JSON.stringify(calls[2].request.input),JSON.stringify({eventId:"event-one",artistId:"artist-one",sceneId:"visual-one"}));
 calls[2].resolve({ok:false,message:"Not authorized"});await started;await tick();
 assert.match(nodes.get("venueStatus").textContent,/Not authorized/);
});

test("canceling a wall confirmation sends no request",async()=>{
 const {nodes,calls,window}=fixture(()=>false);
 window.venueUI.open("wall");calls[0].resolve(response("House"));await tick();
 calls[1].resolve({ok:true,listings:[]});await tick();
 await find(nodes.get("venueBody"),"Run Ad Roll").onclick();
 assert.equal(calls.length,2,"only initial reads occur");
});

test("lazy cue thumbnail is mounted before load and falls back to the available still",async()=>{
 const {nodes,calls,window}=fixture();
 const scene={id:"art",title:"Test cue",kind:"media",artist_id:"artist",media_kind:"image",
  preview_url:"https://example.com/still.png",asset_url:"https://example.com/actual.png"};
 window.venueUI.open("wall");calls[0].resolve({...response("House"),scenes:[scene]});await tick();
 calls[1].resolve({ok:true,listings:[]});await tick();
 const frame=nodes.get("studioInlinePicker").querySelector(".visual-card").firstChild;
 const [placeholder,img]=frame.children;
 assert.equal(placeholder.textContent,"IMAGE");
 assert.equal(img.loading,"lazy");
 assert.equal(img.src,scene.preview_url);
 img.onerror();assert.equal(img.src,scene.asset_url);
 img.onload();assert.deepEqual(frame.children,[img]);
 assert.equal(calls.length,2);
});
