/* Bundled operator workspace. No route navigation or remote HTML. All venue
   mutations use the native, authenticated command bridge. */
(() => {
 const byId=id=>document.getElementById(id);
 const panel=byId("venuePanel"), body=byId("venueBody"), status=byId("venueStatus");
 const titles={wall:"LED Wall",server:"Server Station",stationWall:"Approved wall visuals",upload:"Media uploads",cameras:"Cameras",production:"Production",events:"Events",timer:"Timer",message:"Announcements",performances:"Performances",specials:"Food & drink",birthday:"Birthday",food:"Food challenge",youtube:"YouTube",active:"Active wall items",admin:"Venue administration"};
 const reads=new Set(["wall","server","stationWall","upload","cameras","production","events","timer","performances","food","youtube","active","admin"]);
 let module=null,epoch=0,foregroundRevision=0,pollingEpoch=null,busy=false,data=null,selected=null,libraryQuery="",playlistId="",editorItems=[],eventBucket="upcoming",eventQuery="",foodQuery="",timerSnapshot=null,timerOffset=0;
 let wallTabKey="live",libraryBin="artists",studioViews={},scheduleRequested=false,draggedItem=null;
 const element=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=String(txt);return e};
 const div=(cls,...children)=>{const e=element("div",cls);e.append(...children);return e};
 const heading=t=>element("h3","venue-subtitle",t);
 const small=t=>element("p","hint",t);
 const button=(label,fn,primary=false)=>{const e=element("button","button"+(primary?" primary":""),label);e.type="button";e.onclick=fn;return e};
 const field=(label,input)=>{const node=element("label","venue-field");node.append(element("span","",label),input);return node};
 const input=(type,placeholder="",value="")=>{const e=element("input","venue-input");e.type=type;e.placeholder=placeholder;e.value=value;return e};
 const choose=(options,chosen="")=>{const e=element("select","venue-input");options.forEach(([v,t])=>{const opt=element("option","",t);opt.value=String(v);e.append(opt)});if(chosen)e.value=String(chosen);return e};
 const duration=()=>choose([[5,"5 minutes"],[15,"15 minutes"],[30,"30 minutes"],["tonight","Tonight"]],"15");
 const durationValue=e=>e.value==="tonight"?e.value:Number(e.value);
 const safeUrl=url=>{try{const u=new URL(url);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null}catch{return null}};
 // A lazy image must be attached and laid out before WebKit will request it.
 const thumb=(url,label,fallback,alternate)=>{
  const placeholder=element("span","media-placeholder",label||"MEDIA");
  const frame=div("venue-thumb",placeholder);
  const src=safeUrl(url);
  if(!src){fallback?.(frame);return frame}
  const img=element("img");img.alt="";img.className="thumb-pending";
  img.loading="lazy";img.referrerPolicy="no-referrer";
  img.onload=()=>{img.className="";frame.replaceChildren(img)};
  img.onerror=()=>{const next=safeUrl(alternate);if(next&&img.src!==next){img.src=next;return}frame.replaceChildren(placeholder);fallback?.(frame)};
  frame.append(img);img.src=src;
  return frame;
 };
 const sceneAsset=s=>safeUrl(s?.asset_url)||safeUrl(s?.public_url);
 let frameObserver=null,frameLoads=0;
 const frameQueue=[], frameCache=new Map(),framePending=new Map(),frameJobs=new WeakMap();
 function drainFrames(){
  while(frameLoads<2&&frameQueue.length){
   const {frame,src}=frameQueue.shift();
   if(!frame.isConnected)continue;
   const paint=still=>{if(still&&frame.isConnected){const canvas=element("canvas");canvas.width=still.width;canvas.height=still.height;canvas.getContext("2d").drawImage(still,0,0);frame.replaceChildren(canvas)}};
   if(frameCache.has(src)){paint(frameCache.get(src));continue}
   const pending=framePending.get(src);if(pending){pending.push(paint);continue}
   framePending.set(src,[paint]);frameLoads++;
   const video=element("video");video.muted=true;video.playsInline=true;video.preload="auto";
   const done=(still)=>{
    clearTimeout(timer);video.onloadeddata=video.onerror=null;video.removeAttribute("src");video.load();
    if(frameCache.size>=96)frameCache.delete(frameCache.keys().next().value);
    frameCache.set(src,still);
    const callbacks=framePending.get(src)||[];framePending.delete(src);frameLoads--;
    for(const callback of callbacks)callback(still);
    drainFrames();
   };
   const timer=setTimeout(()=>done(null),8000);
   video.onloadeddata=()=>{
    if(!video.videoWidth||!video.videoHeight){done(null);return}
    const canvas=element("canvas");canvas.width=Math.min(320,video.videoWidth);canvas.height=Math.max(1,Math.round(canvas.width*video.videoHeight/video.videoWidth));
    try{const ctx=canvas.getContext("2d");if(!ctx){done(null);return}ctx.drawImage(video,0,0,canvas.width,canvas.height)}catch{done(null);return}
    done(canvas);
   };
   video.onerror=()=>done(null);video.src=src;
  }
 }
 function queueFrame(frame,src){
  if(typeof IntersectionObserver!=="function")return;
  frameJobs.set(frame,src);
  frameObserver??=new IntersectionObserver(entries=>{
   for(const entry of entries){
    if(!entry.isIntersecting)continue;
    frameObserver?.unobserve(entry.target);
    const src=frameJobs.get(entry.target);if(src)frameQueue.push({frame:entry.target,src});
   }
   drainFrames();
  });
  frameObserver.observe(frame);
 }
 function sceneThumb(scene,label,videoFrame=false){
  const src=sceneAsset(scene);
  if(scene?.kind==="media"&&scene.media_kind==="video"){
   return thumb(scene.preview_url,label,src&&videoFrame?frame=>queueFrame(frame,src):null);
  }
  const still=safeUrl(scene?.preview_url);
  return thumb(still||src,label,null,src);
 }
 const note=(message,kind="info")=>{status.textContent=message;status.dataset.kind=kind;};
 const canUse=key=>current?.desktop?.modules?.includes(key)===true;
 const bridge=async(key,operation,input={})=>{
  const native=window.webkit?.messageHandlers?.venueApi;
  if(!native)throw Error("The native command bridge is unavailable. Install the latest FloBama OS Mac app.");
  const result=await native.postMessage({module:key,operation,input});
  if(!result||typeof result.ok!=="boolean")throw Error(result?.message||"Invalid response from the venue service.");
  return result;
 };
 async function run(operation,input={},options={}){
  if(!module||busy||!canUse(module))return null;
  const key=module,gen=epoch;
  foregroundRevision++;busy=true;panel.classList.add("venue-busy");
  if(!options.quiet)note(options.read?"Loading venue data…":"Sending command to FloBama OS…");
  try{
   const result=await bridge(key,operation,input);
   if(gen!==epoch||!canUse(key))return null;
   if(!result.ok){note(result.message||"Operation was rejected.","error");return null}
   const wallTake=["wall","stationWall"].includes(key)&&["scene","artist","resume","playlist","interactorStart","interactorTake","triviaStart"].includes(operation);
   if(!options.quiet)note(wallTake?"Server accepted · wall output not confirmed":options.read?"Connected · venue data loaded":(result.commandId?"Command queued · awaiting runner":("Server accepted · "+(result.message||"Saved in FloBama OS"))),"ok");
   return result;
  }catch(error){if(gen===epoch)note(error.message||"Connection unavailable. Refresh state before retrying.","error");return null}
  finally{busy=false;panel.classList.remove("venue-busy")}
 }
 function refreshInput(){if(module==="events")return {bucket:eventBucket,query:eventQuery};if(module==="food")return {query:foodQuery};return {}}
 // Polling does not acquire the foreground command lock, rebuild focused forms,
 // or erase command feedback. Any intervening operation invalidates its sample.
 async function pollVenue(){
  if(!data||busy||!canUse(module)||pollingEpoch===epoch)return;
  const key=module,gen=epoch,revision=foregroundRevision;
  pollingEpoch=gen;
  try{
   const result=await bridge(key,"read",refreshInput());
   if(gen!==epoch||revision!==foregroundRevision||!canUse(key)||!result.ok)return;
   data=result;
   if(key==="timer"){setTimer(result);drawTimerState()}
   else updateWallStatus(result);
  }catch{/* Leave the last result visible; the explicit Refresh reports errors. */}
  finally{if(pollingEpoch===gen)pollingEpoch=null}
 }
 async function reload(quiet=false,forceRender=false){
  if(!module||!reads.has(module)||busy)return;
  const gen=epoch;const result=await run("read",refreshInput(),{read:true,quiet});
  if(result&&gen===epoch){
   data=result;
   if(module==="timer"){setTimer(result);return drawTimerState()}
   if(module==="wall"||module==="stationWall"||module==="server"){
    if(quiet&&!forceRender&&byId("venueNow")){updateWallStatus(result);return;}
   }
   render();
  }
 }
 async function command(op,params={},confirmation=""){
  if(confirmation&&!confirm(confirmation))return;
  const key=module,gen=epoch;
  const r=await run(op,params);
  if(r&&key===module&&gen===epoch&&reads.has(key)){const message=status.textContent;await reload(true,true);if(gen===epoch&&canUse(key))note(message,"ok")}
  return r;
 }
 function open(key){
  if(!canUse(key)||!titles[key])return;
  clearRunnerMonitor();stopSyphon();epoch++;module=key;wallTabKey="live";libraryBin="artists";studioViews={};scheduleRequested=false;draggedItem=null;data=null;selected=null;libraryQuery="";playlistId="";editorItems=[];timerSnapshot=null;
  document.body?.classList.toggle("wall-dashboard",key==="wall");
  panel.hidden=false;byId("venueTitle").textContent=titles[key];byId("venueRefresh").hidden=!reads.has(key);body.replaceChildren();
  note("Connecting to FloBama OS…");
  if(reads.has(key)){
   if(key==="timer")renderTimer();
   if(key==="events")renderEvents();
   if(key==="food")renderFood();
   if(!["timer","events","food"].includes(key))body.append(small("Loading authorized venue data…"));
   if(busy){const wait=()=>{if(module!==key||epoch!==opened)return;if(busy)setTimeout(wait,200);else reload()};const opened=epoch;setTimeout(wait,200)}else reload();
  }else{note("Create a visual locally, preview, then send it to the wall.");render()}
 }
 function close(){clearRunnerMonitor();stopSyphon();document.body?.classList.remove("wall-dashboard");module=null;epoch++;data=null;selected=null;timerSnapshot=null;body.replaceChildren();panel.hidden=true;note("")}
 function check(actor){
  if(module&&!actor?.modules?.includes(module)){close();showPage("dashboard")}
 }
 byId("venueRefresh").onclick=()=>reload();
 function updateWallStatus(d){
  const w=d.wall,p=d.playback;
  if(byId("venueNow"))byId("venueNow").textContent=(module==="wall"&&wallTabKey==="live"?"Configured: ":"")+(w?.currentlyPlaying||"No active scene reported");
  if(byId("venueLink")){byId("venueLink").textContent=w?.connected?"Booth runner reported online":"Booth runner not reporting";byId("venueLink").dataset.kind=w?.connected?"ok":"error"}
  if(byId("venueMode"))byId("venueMode").textContent=w?.protectedMode?"Protected artist / interactive mode":w?.activationSource==="server_override"?"Temporary override":p?.mode==="playlist"?"Playlist rotation":p?.mode==="scene"?"Single scene":"Idle / unknown";
  if(module==="wall"&&wallTabKey==="live"){updateProductionStage();updateAdList();}
  const strip=byId("cloudQueue");
  if(strip&&p){
   const items=p.playlist||[];
   let index=items.findIndex(x=>x.sceneId===p.active?.id);
   if(index<0&&items.length)index=0;
   const signature=JSON.stringify([p.revision,index,items]);
   if(strip.dataset.signature!==signature){strip.dataset.signature=signature;strip.replaceChildren();
    if(!items.length)strip.append(small("No active playlist reported."));
    else Array.from({length:Math.min(items.length,16)},(_,n)=>items[(index+n)%items.length]).forEach((item,n)=>{
     const graphic=data?.scenes?.find(s=>s.id===item.sceneId);
     strip.append(div("venue-cue"+(n===0?" selected":""),thumb(graphic?.preview_url||(item.mediaKind==="image"?item.url:null),item.kind==="obs"?"OBS":"VISUAL"),div("venue-cue-meta",element("small","",n===0?"SCHEDULED NOW":n===1?"UP NEXT":"UPCOMING"),element("strong","",item.title),small(item.durationSeconds+" seconds"))));
    });
   }
  }
 }
 const syphonBridge=(operation,id)=>window.webkit?.messageHandlers?.syphonPreview?.postMessage({operation,...(id?{id}:{})});
 let syphonToolsOpen=false,syphonChoice="",syphonActive=false,syphonReading=false,syphonEpoch=0,syphonFrameAt=0,syphonJPEG="",syphonSource="";
 let runnerMonitorKey="",runnerMonitorNode=null,runnerMonitorReady=false,runnerMonitorClock=null,runnerClockReading=false,runnerClockRequestedAt=0;
 function readDirectWallClock(node,video){
  const bridge=window.webkit?.messageHandlers?.directWallClock;
  const now=Date.now();
  if(!bridge||!video.clockKey||runnerClockReading||now-runnerClockRequestedAt<500)return;
  runnerClockReading=true;runnerClockRequestedAt=now;
  void Promise.resolve().then(()=>bridge.postMessage(null)).then(result=>{
   if(node!==runnerMonitorNode)return;
   runnerMonitorClock=result?.key===video.clockKey&&Number.isFinite(result.position)&&result.position>=0&&
    Number.isFinite(result.at)&&Math.abs(Date.now()-result.at)<1500&&typeof result.playing==="boolean"?result:null;
   alignRunnerVideo(node,current?.wall?.monitor,current?.wall?.at);
  }).catch(()=>{if(node===runnerMonitorNode)runnerMonitorClock=null}).finally(()=>{runnerClockReading=false});
 }
 function alignRunnerVideo(node,video,sampledAt){
  if(node!==runnerMonitorNode||!video||runnerMonitorKey!=="v:"+video.id||!Number.isFinite(node.duration)||node.duration<=0)return;
  const now=Date.now(),clock=runnerMonitorClock;
  const direct=clock&&clock.key===video.clockKey&&Math.abs(now-clock.at)<1500;
  if(direct&&!clock.playing){if(!node.paused)node.pause()}
  else if(node.paused&&!node.ended)void node.play().catch(()=>{});
  const position=direct?clock.position+(clock.playing?Math.max(0,now-clock.at)/1000:0):
   Number.isFinite(video.offset)&&Number.isFinite(sampledAt)?Math.max(0,video.offset+Math.max(0,now-sampledAt)/1000):null;
  if(position===null)return;
  const target=video.loop?position%node.duration:position;
  if(target>=node.duration)return;
  const delta=Math.abs(node.currentTime-target),error=video.loop?Math.min(delta,Math.abs(node.duration-delta)):delta;
  // Do not re-seek on every poll: small decode/network variation is normal.
  if(!node.seeking&&error>(direct?0.35:0.85))node.currentTime=target;
 }
 function clearRunnerMonitor(){
  const node=runnerMonitorNode;
  runnerMonitorKey="";runnerMonitorNode=null;runnerMonitorReady=false;runnerMonitorClock=null;
  if(node?.tagName==="VIDEO"){node.pause();node.removeAttribute("src");node.load()}
  node?.remove();
 }
 function updateRunnerMonitor(useSyphon=false){
  const pane=byId("studioRunnerMonitor"),queue=current?.wall;
  if(!pane||!canUse("wall")||module!=="wall"||wallTabKey!=="live"||useSyphon||!queue||Date.now()-queue.at>=8000){
   clearRunnerMonitor();if(pane)pane.hidden=true;return false;
  }
  const item=queue.current!=null?queue.items[queue.current]:null;
  const video=queue.monitor&&/^[a-f0-9]{24}$/.test(queue.monitor.id)?queue.monitor:null;
  const graphic=item?.kind==="image"&&item.hasPreview&&/^[a-f0-9]{16}$/.test(item.previewKey)&&Number.isInteger(item.index)&&item.index>=0&&item.index<120?item:null;
  const key=video?"v:"+video.id:graphic?"i:"+graphic.index+":"+graphic.previewKey:"";
  if(!key){clearRunnerMonitor();pane.hidden=true;return false}
  if(key!==runnerMonitorKey){
   clearRunnerMonitor();runnerMonitorKey=key;
   const node=element(video?"video":"img","studio-runner-media");
   runnerMonitorNode=node;
   const ready=()=>{if(runnerMonitorNode===node){runnerMonitorReady=true;displaySyphon()}};
   node.onerror=()=>{if(runnerMonitorNode===node){runnerMonitorReady=false;displaySyphon()}};
   if(video){
    node.setAttribute("aria-label","Muted preview from Local Runner");node.muted=true;node.defaultMuted=true;node.playsInline=true;node.autoplay=true;node.loop=video.loop===true;
    node.preload="auto";node.disablePictureInPicture=true;node.onloadeddata=ready;
    node.onloadedmetadata=()=>alignRunnerVideo(node,current?.wall?.monitor,current?.wall?.at);
    node.onended=()=>{if(!node.loop&&runnerMonitorNode===node){runnerMonitorReady=false;displaySyphon()}};
    node.src="wall-monitor/"+video.id;
   }else{
    node.alt="Current Local Runner graphic";node.onload=ready;node.src="wall-preview/"+graphic.index+"/"+graphic.previewKey;
   }
  }
  if(runnerMonitorNode?.parentElement!==pane)pane.replaceChildren(runnerMonitorNode);
  if(video&&runnerMonitorNode){
   readDirectWallClock(runnerMonitorNode,video);
   alignRunnerVideo(runnerMonitorNode,video,queue.at);
  }
  pane.hidden=!runnerMonitorReady;
  return runnerMonitorReady;
 }
 function displaySyphon(){
  const panel=byId("studioSyphonFrame"),hint=byId("studioProgramLabel");
  if(!panel||!hint)return;
  const fresh=syphonActive&&syphonJPEG&&Date.now()-syphonFrameAt<2000;
  panel.hidden=!fresh;
  if(fresh&&panel.getAttribute("src")!==syphonJPEG)panel.src=syphonJPEG;
  else if(!fresh)panel.removeAttribute("src");
  const runner=updateRunnerMonitor(Boolean(fresh));
  const stage=byId("studioStage");
  if(stage)stage.classList.toggle("studio-program-connected",Boolean(fresh)||runner);
  const synced=runnerMonitorClock&&Date.now()-runnerMonitorClock.at<1500;
  hint.textContent=fresh?"Syphon · "+syphonSource:runner?"Local Runner preview · "+(synced?"direct wall clock · ":"")+"muted":current?.wall?"No playable local visual · configured cue":"Local Runner unavailable · configured cue";
 }
 function stopSyphon(){
  if(!syphonActive&&!syphonChoice)return;
  syphonEpoch++;syphonActive=false;syphonFrameAt=0;syphonJPEG="";syphonSource="";syphonChoice="";
  void Promise.resolve(syphonBridge("stop")).catch(()=>{});
  displaySyphon();
 }
 async function pollSyphon(){
  if(!syphonActive||syphonReading||!canUse("wall")||module!=="wall"||wallTabKey!=="live")return;
  const gen=syphonEpoch;syphonReading=true;
  try{
   const data=await syphonBridge("frame");
   if(gen!==syphonEpoch)return;
   if(data?.state==="frame"&&typeof data.jpeg==="string"&&data.jpeg.length<410000&&/^[A-Za-z0-9+/]+={0,2}$/.test(data.jpeg)){
    syphonFrameAt=Date.now();syphonJPEG="data:image/jpeg;base64,"+data.jpeg;syphonSource=data.label||"Local publisher";
   }else if(["disconnected","restricted","unavailable"].includes(data?.state)){stopSyphon()}
  }catch{if(gen===syphonEpoch)stopSyphon()}
  finally{syphonReading=false;displaySyphon()}
 }
 function syphonPicker(){
  const options=choose([["","Choose a local publisher"]]);options.setAttribute("aria-label","Syphon publisher");
  const hint=element("small","hint","Syphon works on the publisher's Mac; it is not a remote feed.");
  options.hidden=true;
  const search=button("Find Syphon feed",async()=>{
   let result;
   try{result=await syphonBridge("publishers");if(!result){hint.textContent="Install the latest FloBama OS Mac app for Syphon.";return}}catch{hint.textContent="Syphon is unavailable.";return}
   if(module!=="wall"||wallTabKey!=="live"||!canUse("wall")||!options.isConnected)return;
   options.replaceChildren(...choose([["","Choose a local publisher"],...(result.publishers||[]).map(p=>[p.id,[p.app,p.name].filter(Boolean).join(" / ")])]).children);
   options.value=syphonChoice;
   options.hidden=!(result.publishers||[]).length;connect.disabled=!options.value;
   hint.textContent=result.state==="unavailable"?"A Metal-capable Syphon framework must be installed on this Mac.":
     result.state==="no-publisher"?"No Syphon publisher is running on this Mac. The current output is unchanged.":
     result.state==="available"?"Choose the publisher that carries the wall's program.":"Syphon is not available to this account.";
  });
  const connect=button("Monitor",async()=>{
   const id=options.value;if(!id)return;
   const gen=++syphonEpoch;syphonChoice=id;syphonActive=false;syphonJPEG="";displaySyphon();
   try{
    const result=await syphonBridge("select",id);
    if(gen!==syphonEpoch||module!=="wall"||wallTabKey!=="live"||!canUse("wall"))return;
    syphonActive=result?.state==="waiting";hint.textContent=syphonActive?"Waiting for the first published frame.":"Could not connect to that publisher.";
    if(syphonActive)void pollSyphon();
   }catch{if(gen===syphonEpoch){hint.textContent="Could not connect to that publisher.";stopSyphon()}}
  });connect.disabled=true;options.onchange=()=>{connect.disabled=!options.value};
  const stop=button("Stop monitor",()=>{stopSyphon();hint.textContent="Preview stopped. Wall output unchanged."});
  const tools=element("details","studio-syphon-tools");
  tools.open=syphonToolsOpen;
  tools.ontoggle=()=>{syphonToolsOpen=tools.open};
  tools.append(element("summary","","Syphon feed options"),div("actions",search,options,connect,stop),hint);
  return tools;
 }
 function wallTab(key,bin){
  if(key!=="live"){clearRunnerMonitor();stopSyphon();}
  if(bin){libraryBin=bin;libraryQuery=""}
  wallTabKey=key;
  render();
 }
 function labeledButton(label,detail,action,enabled=true,primary=false){
  const b=button(label,action,primary);b.disabled=!enabled;if(detail)b.title=detail;return b;
 }
 function actionSection(title,action=null){
  const head=div("studio-section-head",heading(title),...(action?[action]:[]));
  return div("studio-block",head);
 }
 function productionStage(){
  const fallback=div("studio-stage-fallback");fallback.id="studioStageFallback";
  const frame=element("img","studio-syphon-frame");frame.id="studioSyphonFrame";frame.alt="Selected local Syphon program feed";frame.hidden=true;
  const runner=div("studio-runner-monitor");runner.id="studioRunnerMonitor";runner.hidden=true;
  const stage=div("studio-stage",fallback,runner,frame);stage.id="studioStage";
  const programLabel=element("span","studio-chip","No live feed");programLabel.id="studioProgramLabel";
  const next=div("studio-next");next.id="studioNext";
  const clock=element("strong","studio-time","—");clock.id="studioTime";
  const progress=element("progress","studio-progress");progress.id="studioProgress";progress.max=1;
  const scene=choose([["","Select OBS scene"],...(data.scenes||[]).filter(s=>s.kind==="obs").map(s=>[s.id,s.obs_scene_name||s.title])]);
  const sceneSwitch=labeledButton("Switch scene","Sets the active wall scene.",()=>{const s=data.scenes.find(s=>s.id===scene.value);if(s)command("scene",{sceneId:s.id},"Switch the wall to "+s.title+"?")},false);
  scene.onchange=()=>{sceneSwitch.disabled=!data.canTake||!scene.value};
  const picker=div("studio-inline-picker",heading("Select a cue"));picker.id="studioInlinePicker";
  libraryPicker(picker,true);
  const live=div("studio-left",div("studio-section-head",heading("Live production"),programLabel),
   stage,syphonPicker(),div("studio-section-head",div("studio-state",element("strong",""),element("span","venue-state"),element("small","hint")),clock),
   progress,picker,div("studio-quick-controls",
    div("actions studio-switch",field("OBS scene",scene),sceneSwitch),
    div("actions studio-transport",labeledButton("Return to rotation","Starts the configured house playlist.",()=>command("resume",{},"Return to the house ad rotation?"),Boolean(data.canTake&&data.defaultPlaylistId)))),
   div("studio-next-line",heading("Next up"),next));
  const labels=live.querySelector(".studio-state").children;labels[0].id="venueNow";labels[1].id="venueLink";labels[2].id="venueMode";
  return live;
 }
 function stageImage(local,scene){
  if(local?.hasPreview)return wallCard(local,"RUNNER SCHEDULE",deliveryLabel(local));
  if(scene)return thumb(scene.preview_url,scene.media_kind==="video"?"VIDEO CUE":scene.kind==="obs"?"OBS SCENE":"VISUAL CUE");
  return div("studio-stage-empty",element("strong","","No preview available"),small("Local Runner previews cached visuals on this Mac, not the physical display or OBS scenes."));
 }
 function updateProductionStage(){
  const stage=byId("studioStageFallback");if(!stage)return;
  const queue=current?.wall;
  const playback=data?.playback;
  const active=playback?.active;
  const runtime=data?.wall;
  const sameMode=queue?.mode===playback?.mode&&(!playback?.playlistId||queue?.playlistId===playback.playlistId)&&!runtime?.protectedMode&&runtime?.activationSource!=="server_override";
  const local=sameMode&&queue?.current!=null?queue.items[queue.current]:null;
  const after=local&&queue.mode==="playlist"&&queue.items.length>1?queue.items[(queue.current+1)%queue.items.length]:null;
  const scene=data.scenes?.find(s=>s.id===active?.id)||(active?.mediaKind==="image"?{kind:"media",preview_url:active.url}:null);
  const next=byId("studioNext");
  const state=JSON.stringify([local?.previewKey,local?.index,scene?.preview_url,active?.id,after?.index,after?.previewKey,queue?.mode,playback?.revision,runtime?.connected]);
  if(stage.dataset.signature!==state){
   stage.dataset.signature=state;
   stage.replaceChildren(stageImage(local,scene),element("span","studio-stage-caption",local?"RUNNER SCHEDULE · NOT LIVE":"CONFIGURED CUE · NOT LIVE"));
   next.replaceChildren(after?wallCard(after,"SCHEDULED NEXT",deliveryLabel(after)):small("No next cue reported from the local Runner."));
  }
  // The existing player can advance videos on ended, not fixed duration. Only
  // show a countdown as a schedule estimate for deterministic local slots.
  const timed=local&&queue.mode==="playlist"&&queue.items.every(i=>i.kind==="image"||i.kind==="obs")&&queue.remaining!=null;
  const remaining=timed?Math.max(0,queue.remaining-Math.floor(Math.max(0,Date.now()-queue.at)/1000)):null;
  byId("studioTime").textContent=remaining==null?"—":Math.floor(remaining/60)+":"+String(remaining%60).padStart(2,"0")+" est.";
  const progress=byId("studioProgress");progress.hidden=remaining==null;
  if(remaining!=null)progress.value=Math.max(0,Math.min(1,1-remaining/local.duration));
  byId("venueMode").textContent=(runtime?.activationSource==="server_override"?"Temporary override":runtime?.activationSource==="artist_auto"?"Automatic artist":runtime?.activationSource==="manual"?"Manual selection":playback?.mode==="playlist"?"Rotation":playback?.mode==="scene"?"Configured scene":"Mode not reported")+
    (current?.runner?.obsConnected&&current.runner.programScene?" · OBS: "+current.runner.programScene:"");
 }
 function studioRow(scene,title,detail,actions=[]){
  return div("studio-row",sceneThumb(scene,scene?.kind==="obs"?"OBS":scene?.media_kind==="video"?"VIDEO":"MEDIA"),
   div("studio-row-copy",element("strong","",title),element("small","hint",detail)),div("actions",...actions));
 }
 function studioTake(s,label="Take"){
  return labeledButton(label,"Activates this cue; wait for output confirmation.",()=>command("scene",{sceneId:s.id},"Take "+s.title+" to the LED wall?"),Boolean(data.canTake),true);
 }
 function controlCenter(){
  const canRoll=Boolean(data.canTake&&data.defaultPlaylistId);
  const head=div("studio-section-head",heading("Control center"),labeledButton("Run Ad Roll",canRoll?"Activate the house ad roll.":"Configure a house ad roll first.",()=>command("resume",{},"Run the house ad roll on the LED wall?"),canRoll,true));
  const artists=actionSection("Today’s artists",div("lineup-tools",
   button("Refresh lineup",()=>loadStudio("schedule")),button("+ Visual",()=>wallTab("library","artists"))));
  artists.classList.add("studio-artists");
  const today=studioViews.schedule;
  if(!today)artists.append(small("Load the venue’s scheduled artist visuals."));
  else if(!today.listings.length)artists.append(small("No performances scheduled today."));
  for(const event of today?.listings||[]){
   let when="Time unavailable";
   try { when=new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",timeZone:today.timeZone}).format(new Date(event.startsAt)) } catch{}
   if(!event.artists.length)artists.append(studioRow(null,event.title,when+" · no linked artist"));
   for(const artist of event.artists){
    const scenes=artist.sceneIds.map(id=>data.scenes.find(s=>s.id===id)).filter(Boolean);
    const initial=scenes.find(s=>s.id===artist.defaultSceneId)||scenes[0];
    const selector=scenes.length>1?choose(scenes.map(s=>[s.id,s.title]),initial?.id):null;
    if(selector)selector.setAttribute("aria-label",artist.name+" visual");
    const chosen=()=>scenes.find(s=>s.id===selector?.value)||initial;
    artists.append(studioRow(initial,artist.name,when+" · "+event.title,[
     ...(selector?[selector]:[]),
     labeledButton("Preview","Stage this artist graphic without changing output.",()=>{selected=chosen();libraryBin="artists";libraryQuery="";render()},Boolean(initial)),
     labeledButton("Start","Use the event's linked artist visual.",()=>{const s=chosen();if(s)command("artist",{eventId:event.eventId,artistId:artist.artistId,sceneId:s.id},"Start "+artist.name+" on the LED wall?")},Boolean(initial&&data.canTake),true),
    ]));
   }
  }
  const manual=actionSection("Manual cue",button("Browse cues",()=>byId("studioInlinePicker")?.querySelector?.("input")?.focus()));
  const manualSelection=div("studio-manual-selection");manualSelection.id="studioManual";manual.append(manualSelection);
  const rotation=actionSection("Ad Roll",data.canConfigure&&data.defaultPlaylistId?button("+ Add cue",async()=>{wallTab("library","uploads");await loadEditor(data.defaultPlaylistId);byId("playlistEditor")?.scrollIntoView?.({block:"nearest"})}):null);
  const rows=div("studio-ad-list");rows.id="studioAdList";rotation.append(rows);
  return div("studio-right",head,artists,manual,rotation);
 }
 function updateAdList(){
  const list=byId("studioAdList");if(!list)return;
  const p=data?.playback;
  const signature=JSON.stringify([p?.revision,p?.playlistId,current?.wall?.current,current?.wall?.playlistId]);
  if(list.dataset.signature===signature)return;list.dataset.signature=signature;list.replaceChildren();
  if(!p?.playlist?.length){list.append(small("No active ad roll reported. Manage saved playlists in Media Library."));return}
  const q=current?.wall;
  const verified=q?.playlistId&&q.playlistId===p.playlistId&&q.items.length===p.playlist.length;
  for(const [i,cue] of p.playlist.entries()){
   const scene=data.scenes?.find(s=>s.id===cue.sceneId);
   const local=verified&&q.items[i]?.slotId===cue.id?q.items[i]:null;
   const mark=local&&q.current===i?"Scheduled now":local&&q.current!=null&&(q.current+1)%q.items.length===i?"Scheduled next":"Queued";
   const row=studioRow(scene||{kind:cue.kind,preview_url:cue.mediaKind==="image"?cue.url:null},cue.title,
    mark+" · "+cue.durationSeconds+" sec"+(local?" · "+deliveryLabel(local):""),
    scene?[button("Preview",()=>{selected=scene;libraryBin=scene.kind==="obs"?"obs":scene.artist_id?"artists":"uploads";libraryQuery="";render()}),studioTake(scene,"Start")]:[]);
   row.classList.toggle("studio-current",mark==="Scheduled now");list.append(row);
  }
 }
 async function loadStudio(key){
  const gen=epoch;
  const operation={schedule:"schedule",interactor:"interactorRead",trivia:"triviaRead"}[key];if(!operation)return;
  const r=await run(operation,{},{read:true,quiet:true});
  if(r&&epoch===gen){studioViews[key]=r;if(wallTabKey===key||(key==="schedule"&&["live","library"].includes(wallTabKey)))render()}
 }
 async function studioCommand(tab,op,input,confirmation){
  if(confirmation&&!confirm(confirmation))return;
  if(await run(op,input)){await loadStudio(tab);void pollVenue()}
 }
 function interactorTab(){
  const r=studioViews.interactor, s=r?.session;
  body.append(heading("Audience Interactor"),button("Refresh session",()=>loadStudio("interactor")));
  if(!r){body.append(small("Load the current audience session to see its controls."));return}
  if(!s){
   const title=input("text","Optional session title");title.maxLength=160;
   body.append(div("actions",field("Session",title),button("Open lobby",()=>studioCommand("interactor","interactorStart",title.value.trim()?{title:title.value.trim()}:{},"Open the Audience Interactor lobby on the wall?"),true)));return;
  }
  body.append(div("studio-block",heading(s.title),small("Join code "+s.joinCode+" · "+s.guestCount+" guests"),div("actions",
    button(s.votingOpen?"Close voting":"Open voting",()=>studioCommand("interactor","interactorVote",{votingOpen:!s.votingOpen})),
    button(s.resultsRevealed?"Hide results":"Reveal results",()=>studioCommand("interactor","interactorReveal",{resultsRevealed:!s.resultsRevealed})),
    button("Return to lobby",()=>studioCommand("interactor","interactorClear",{},"Clear the active audience tool?")),
    button("End session",()=>studioCommand("interactor","interactorEnd",{},"End the current audience session?")))));
  for(const tool of r.tools)body.append(studioRow(null,tool.title,tool.id===s.activeToolId?"On wall":tool.kind,[button("Put on wall",()=>studioCommand("interactor","interactorTake",{toolId:tool.id},"Put "+tool.title+" on the wall?"),true)]));
 }
 function triviaTab(){
  const r=studioViews.trivia;
  body.append(heading("Shoals Trivia"),button("Refresh trivia",()=>loadStudio("trivia")));
  if(!r){body.append(small("Load the current session and question packs."));return}
  if(r.session){
   body.append(small("Session "+r.session.status+" · join code "+r.session.joinCode),button("End trivia",()=>studioCommand("trivia","triviaEnd",{},"End this trivia session?")));return;
  }
  const pack=choose([["","Choose a pack"],...r.packs.map(p=>[p.id,p.title+" · "+p.questionCount+" questions"])]);
  const count=input("number","Questions","10"),lobby=input("number","Lobby seconds","60"),time=input("number","Question seconds","20");
  count.min=1;count.max=50;lobby.min=15;lobby.max=600;time.min=8;time.max=120;
  body.append(div("venue-form",field("Pack",pack),field("Questions",count),field("Lobby seconds",lobby),field("Question seconds",time),
   button("Start trivia",()=>{if(pack.value)studioCommand("trivia","triviaStart",{packId:pack.value,questionCount:Number(count.value),lobbySeconds:Number(lobby.value),questionSeconds:Number(time.value)},"Start this trivia game on the wall?")},true)));
 }
 async function videoPoster(file){
  const url=URL.createObjectURL(file),video=element("video");
  try{
   video.muted=true;video.preload="auto";
   await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error("Preview timed out.")),3000);
    video.onloadeddata=()=>{clearTimeout(timeout);resolve()};
    video.onerror=()=>{clearTimeout(timeout);reject(Error("Preview unavailable."))};
    video.src=url;
   });
   const canvas=element("canvas");
   canvas.width=Math.min(480,video.videoWidth);canvas.height=Math.max(1,Math.round(canvas.width*video.videoHeight/video.videoWidth));
   const ctx=canvas.getContext("2d");
   if(!ctx||!canvas.width)return null;
   ctx.drawImage(video,0,0,canvas.width,canvas.height);
   return await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.82));
  }catch{return null}
  finally{video.removeAttribute("src");video.load();URL.revokeObjectURL(url)}
 }
 function wallUploadPanel(){
  const block=actionSection("Upload to Media Library");
  const file=input("file");file.accept=".png,.mp4,image/png,video/mp4";
  const title=input("text","Visual name");title.maxLength=160;
  const roster=data.canAssignArtist?(studioViews.schedule?.listings||[]).flatMap(event=>event.artists.map(artist=>[event.eventId+" "+artist.artistId,artist.name+" · "+event.title])):[];
  const artist=choose([["","No artist assignment"],...roster]);
  const add=choose([["","Save to library only"],...(data.canConfigure?(data.playlists||[]).map(p=>[p.id,p.name]):[])]);
  const duration=input("number","","15");duration.min=1;duration.max=600;
  const updateChoices=()=>{add.disabled=!!artist.value;duration.disabled=!!artist.value||!add.value};artist.onchange=add.onchange=updateChoices;updateChoices();
  const save=button("Upload visual",async()=>{
   if(busy||!canUse("wall"))return;
   const picked=file.files?.[0], mediaType=picked?.type;
   if(!picked||!["image/png","video/mp4"].includes(mediaType)||picked.size<1||picked.size>50*1024*1024){note("Choose a PNG or MP4 up to 50 MB.","error");return;}
   const name=(title.value.trim()||picked.name.replace(/\.[^.]+$/,"")).slice(0,160);
   const [eventId,artistId]=artist.value.split(" ");
   const playlist=!artist.value?add.value:"",seconds=Number(duration.value);
   if(playlist&&(!Number.isInteger(seconds)||seconds<1||seconds>600)){note("Use a duration between 1 and 600 seconds.","error");return}
   const gen=epoch,payload={contentType:mediaType,sizeBytes:picked.size,...(artistId?{eventId,artistId}:{})};
   const grant=await run("wallMediaPrepare",payload);
   if(!grant||epoch!==gen||!canUse("wall"))return;
   const url=safeUrl(grant.uploadUrl);
   if(!url){note("Invalid signed upload destination.","error");return;}
   const put=async(target,blob,name)=>{
    const form=new FormData();form.append("cacheControl","3600");form.append("",blob,name);
    const response=await fetch(target,{method:"PUT",headers:{"apikey":grant.publicKey,"x-upsert":"false"},body:form,redirect:"error",credentials:"omit",signal:AbortSignal.timeout(180000)});
    if(!response.ok)throw Error("Upload failed ("+response.status+").");
   };
   foregroundRevision++;busy=true;panel.classList.add("venue-busy");note("Uploading "+name+"…");
   try{
    await put(url,picked,"wall-media");
    const posterUrl=mediaType==="video/mp4"&&safeUrl(grant.posterUploadUrl);
    if(posterUrl&&new URL(posterUrl).origin===new URL(url).origin&&epoch===gen&&canUse("wall")){
     const poster=await videoPoster(picked);
     if(poster&&epoch===gen&&canUse("wall"))await put(posterUrl,poster,"poster.jpg").catch(()=>{});
    }
   }catch(error){if(epoch===gen)note(error.message||"Could not upload this visual.","error");return}
   finally{busy=false;panel.classList.remove("venue-busy")}
   if(epoch!==gen||!canUse("wall"))return;
   const result=await run("wallMediaSave",{...payload,id:grant.id,title:name});
   if(!result||epoch!==gen)return;
   if(playlist&&result.sceneId){
    if(!await run("addItem",{playlistId:playlist,sceneId:result.sceneId,durationSeconds:seconds})){
     if(epoch===gen)note("Saved to the library, but not added to the playlist. Add the existing visual there; don’t upload it again.","error");return;
    }
   }
   if(epoch!==gen)return;
   const message=playlist?"Uploaded and added to the playlist. No manual take was sent.":"Uploaded to the library. Nothing was taken to the wall.";
   await reload(true,true);if(epoch===gen)note(message,"ok");
  },true);
  block.append(small("PNG or MP4 · up to 50 MB. Uploads do not take a visual on air."),div("venue-form",field("File",file),field("Name",title),
   ...(roster.length?[field("Assign to today’s artist",artist)]:[]),...(data.canConfigure?[field("Add to playlist",add),field("Duration (seconds)",duration)]:[]),save));
  return block;
 }
 const mediaBins=[
  ["artists","Artist Visuals","No linked artist visuals are available.",s=>Boolean(s.artist_id)&&s.kind==="media"],
  ["uploads","Uploads","No unassigned wall uploads are available.",s=>!s.artist_id&&s.kind==="media"],
  ["obs","OBS Scenes","No approved OBS scenes are available.",s=>s.kind==="obs"],
 ];
 function updateManualCue(){
  byId("studioManual")?.replaceChildren(selected?studioRow(selected,selected.title,"Selected · not on air",[studioTake(selected)]):
   small("Preview an artist, uploaded graphic, or OBS scene before taking it."));
 }
 function libraryPicker(target=body,embedded=false){
  const nav=div("studio-bins");nav.setAttribute("aria-label","Media bins");
  for(const [key,label,,includes] of mediaBins){
   const count=(data.scenes||[]).filter(includes).length;
   const b=button(label,()=>{libraryBin=key;libraryQuery="";if(!includes(selected||{}))selected=null;render()});
   b.setAttribute("aria-pressed",libraryBin===key?"true":"false");
   b.append(element("span","studio-bin-count",String(count)));nav.append(b);
  }
  const [,label,empty,includes]=mediaBins.find(([key])=>key===libraryBin)||mediaBins[0];
  const search=input("search","Search "+label,libraryQuery);search.setAttribute("aria-label","Search "+label);
  const gallery=div("venue-gallery studio-library-grid");
  const preview=div("studio-library-preview");
  const layout=div("studio-library"+(embedded?" studio-picker-compact":""),div("studio-library-browser",search,gallery),preview);
  const setPreview=()=>{
   preview.replaceChildren(heading("Cue preview"));
   const chosen=(data.scenes||[]).find(scene=>scene.id===selected?.id&&includes(scene));
   if(embedded){preview.hidden=!chosen;layout.classList.toggle("has-cue-preview",Boolean(chosen));}
   if(!chosen){if(!embedded)preview.append(small("Select a cue to preview it. This never changes the wall."));return}
   const videoSrc=chosen.kind==="media"&&chosen.media_kind==="video"?sceneAsset(chosen):null;
   const still=()=>sceneThumb(chosen,chosen.kind==="obs"?"OBS SCENE":chosen.media_kind==="video"?"VIDEO":"VISUAL");
   const content=chosen.kind==="obs"
    ? small(chosen.preview_url?"Stored scene still.":"This OBS scene has no stored still. Use OBS to verify its picture.")
    : small(videoSrc?"Video preview is muted and does not play on the wall.":chosen.preview_url||sceneAsset(chosen)?"Media still. Not a live feed.":"No stored still for this upload.");
   const frame=div("studio-bin-frame");
   if(videoSrc){
    const video=element("video","studio-cue-video");
    video.controls=true;video.muted=true;video.playsInline=true;video.preload="auto";
    if(safeUrl(chosen.preview_url))video.poster=safeUrl(chosen.preview_url);
    video.setAttribute("aria-label","Preview "+chosen.title);
    video.onerror=()=>{frame.replaceChildren(still());content.textContent="Could not play the video preview.";};
    frame.append(video);video.src=videoSrc;
   }else frame.append(still());
   preview.append(frame,
    div("studio-preview-meta",element("strong","",chosen.title),...(chosen.obs_scene_name?[small("OBS scene: "+chosen.obs_scene_name)]:[]),content),
    div("actions",...(embedded?[]:[button("Preview below live player",()=>wallTab("live"))]),studioTake(chosen,"Take to wall")));
  };
  const draw=()=>{
   libraryQuery=search.value;
   for(const node of gallery.querySelectorAll?.(".venue-thumb")||[])frameObserver?.unobserve(node);
   gallery.replaceChildren();
   const q=libraryQuery.trim().toLowerCase();
   const candidates=(data.scenes||[]).filter(s=>includes(s)&&[s.title,s.obs_scene_name].some(v=>String(v||"").toLowerCase().includes(q)));
   if(!candidates.length){gallery.append(small(q?"No cues match your search.":empty));return}
   for(const s of candidates){
    const b=button("",()=>{selected=s;gallery.querySelectorAll("button").forEach(e=>{const active=e.dataset.id===s.id;e.classList.toggle("selected",active);e.setAttribute("aria-pressed",String(active))});setPreview();updateManualCue()});
    b.className="visual-card"+(selected?.id===s.id?" selected":"");
    b.dataset.id=s.id;b.setAttribute("aria-pressed",String(selected?.id===s.id));
    b.append(sceneThumb(s,s.kind==="obs"?"OBS SCENE":s.media_kind==="video"?"VIDEO":"IMAGE",true),
     div("venue-cue-meta",element("strong","",s.title),element("small","",s.obs_scene_name||label)));
    gallery.append(b)
   }
  };
  search.oninput=draw;
  target.append(nav,layout);draw();setPreview();
 }
 function studioPanel(){
  if(!data){body.append(small("Loading authorized venue data…"));return}
  const tabs=[["live","Live"],...(data.canInteractor?[["interactor","Interactor"]]:[]),...(data.canTrivia?[["trivia","Trivia"]]:[]),["custom","Custom"],["library","Media Library"]];
  if(!tabs.some(([key])=>key===wallTabKey))wallTabKey="live";
  body.dataset.wallTab=wallTabKey;
  const nav=div("studio-tabs");nav.setAttribute("aria-label","LED Wall sections");
  for(const [key,label] of tabs){
   const b=button(label,()=>{wallTab(key);if(!studioViews[key])void loadStudio(key)});b.setAttribute("aria-current",wallTabKey===key?"page":"false");nav.append(b);
  }
  body.append(nav);
  if(wallTabKey!=="live"){
   const subpanel=div("studio-subpanel");
   if(wallTabKey==="interactor")interactorTab();
   else if(wallTabKey==="trivia")triviaTab();
   else if(wallTabKey==="custom"){
    const tools=["timer","message","specials","birthday","upload","youtube","active"].filter(canUse);
    body.append(heading("Temporary wall content"),tools.length?div("actions",...tools.map(key=>button(titles[key],()=>showNativeModule(key)))):small("No custom tools are assigned to your account."));
   }else{
    libraryPicker();
    if(data.canUpload&&libraryBin!=="obs")body.append(wallUploadPanel());
    else if(libraryBin==="uploads"&&canUse("upload"))body.append(button("Open Server Station uploads",()=>showNativeModule("upload"),true));
    wallPlaylists();
   }
   while(nav.nextSibling)subpanel.append(nav.nextSibling);
   body.append(subpanel);
   return;
  }
  body.append(div("studio-grid",productionStage(),controlCenter()));
  updateManualCue();updateWallStatus(data);displaySyphon();
  if(!studioViews.schedule&&!scheduleRequested){scheduleRequested=true;queueMicrotask(()=>{if(module==="wall"&&wallTabKey==="live")void loadStudio("schedule")})}
 }
 function wallPanel(){
  const now=div("venue-program");
  const live=div("venue-metric",element("small","","VENUE STATE"),element("h2","","—"),element("span","venue-state","—"),element("span","hint","—"));
  live.children[1].id="venueNow";live.children[2].id="venueLink";live.children[3].id="venueMode";
  const picked=div("venue-metric",element("small","","PREVIEW / TAKE"),div("preview-slot",small("Choose a visual below to preview.")));
  picked.children[1].id="venuePreview";
  now.append(live,picked);body.append(now);
  body.append(div("actions",labeledButton(module==="wall"?"Activate house playlist":"Return to house rotation","Start the configured house rotation.",()=>command("resume",{},"Activate the default house playlist?"),module==="stationWall"||Boolean(data.canTake&&data.defaultPlaylistId),true),button("Refresh venue state",()=>reload()),...(module==="wall"&&data?.canConfigure?[button("Create runner pairing code",async()=>{if(!confirm("Create a new LED runner pairing code? This does not change playback."))return;const r=await run("pair");if(r){note("Pairing code: "+r.pairingCode+" · valid for 10 minutes","ok");byId("runnerPairCode").value=r.pairingCode||""}})]:[])));
  body.append(heading("Current rotation"),div("venue-filmstrip"));body.lastChild.id="cloudQueue";
  body.append(heading("Choose a visual"));
  const search=input("search","Search band visuals, ads, scenes",libraryQuery);
  const gallery=div("venue-gallery");
  function renderGallery(){
   gallery.replaceChildren();const q=search.value.toLowerCase();libraryQuery=search.value;
   const matches=(data?.scenes||[]).filter(s=>s.title.toLowerCase().includes(q)||String(s.kind).includes(q));
   if(!matches.length)gallery.append(small("No visuals found."));
   matches.forEach(s=>{
    const visual=button("",()=>{selected=s;gallery.querySelectorAll(".visual-card").forEach(e=>e.classList.toggle("selected",e.dataset.id===s.id));renderPreview()});
    visual.className="visual-card"+(selected?.id===s.id?" selected":"");visual.dataset.id=s.id;
    visual.append(thumb(s.preview_url,s.kind==="obs"?"OBS SCENE":s.media_kind==="video"?"VIDEO":s.kind.toUpperCase()),div("venue-cue-meta",element("strong","",s.title),element("small","",s.artist_id?"Artist visual":s.kind)));
    gallery.append(visual)
   });
  }
  function renderPreview(){
   const container=byId("venuePreview");container.replaceChildren();
   if(!selected){container.append(small("Choose a visual below to preview."));return}
   const s=selected;container.append(thumb(s.preview_url,s.kind.toUpperCase()),element("strong","",s.title),
   labeledButton("TAKE TO WALL","Set the active wall visual.",()=>command("scene",{sceneId:s.id},"Set "+s.title+" as the venue's active LED wall visual?"),module==="stationWall"||Boolean(data.canTake),true));
  }
  search.oninput=renderGallery;body.append(search,gallery);renderGallery();renderPreview();
  wallPlaylists();
  updateWallStatus(data||{});
 }
 function wallPlaylists(){
  body.append(heading("Playlists"));
  const list=div("venue-list");
  (data?.playlists||[]).forEach(p=>list.append(div("venue-list-row",div("",element("strong","",p.name),small(p.id===data.defaultPlaylistId?"House rotation":"Saved playlist")),div("actions",labeledButton("Activate","Start this playlist.",()=>command("playlist",{playlistId:p.id},"Activate "+p.name+" on the wall?"),module==="stationWall"||Boolean(data.canTake),true),...(module==="wall"&&data.canConfigure?[button("Edit queue",()=>loadEditor(p.id))]:[])))));
  if(!data?.playlists?.length)list.append(small("No playlists found."));body.append(list);
  if(module==="wall"&&data?.canConfigure){
   const name=input("text","New playlist name");name.maxLength=120;
   body.append(div("actions",name,button("Create playlist",async()=>{if(!name.value.trim())return;await command("createPlaylist",{name:name.value.trim()})})));
   const editor=div("panel");editor.id="playlistEditor";editor.hidden=true;body.append(editor);
   if(playlistId)loadEditor(playlistId);
  }
 }
 async function loadEditor(id){
  if(!canUse("wall")||module!=="wall")return;
  const r=await run("playlistItems",{playlistId:id},{read:true,quiet:true});
  if(!r)return;
  playlistId=id;editorItems=r.items||[];drawEditor()
 }
 function drawEditor(){
  const editor=byId("playlistEditor");if(!editor)return;editor.hidden=false;editor.replaceChildren(heading("Edit playlist queue"));
  const selector=choose([["","Choose a visual"],...(data.scenes||[]).filter(s=>!["trivia","audience"].includes(s.kind)).map(s=>[s.id,s.title])]);
  const seconds=input("number","Seconds","15");seconds.min=1;seconds.max=600;
  editor.append(div("actions",selector,seconds,button("Add visual",async()=>{if(!selector.value)return;if(await run("addItem",{playlistId,sceneId:selector.value,durationSeconds:Number(seconds.value)}))await loadEditor(playlistId)},true)));
  for(const [i,item] of editorItems.entries()){
   const duration=input("number","",String(item.duration_seconds));duration.min=1;duration.max=600;
   const enabled=input("checkbox");enabled.checked=Boolean(item.enabled);
   const moveTo=async next=>{
    if(next<0||next>=editorItems.length||next===i)return;
    const ids=editorItems.map(x=>x.id);const [moved]=ids.splice(i,1);ids.splice(next,0,moved);
    if(await run("reorderItems",{playlistId,ids}))await loadEditor(playlistId)
   };
   const label=element("strong","",item.title);
   const scene=data.scenes?.find(s=>s.id===item.scene_id);
   const handle=element("span","studio-grip","⠿");handle.title="Drag to reorder. Up and Down buttons also work.";handle.draggable=true;
   const row=div("venue-list-row studio-edit-row",handle,thumb(scene?.preview_url,item.kind==="obs"?"OBS":"MEDIA"),label,div("actions",field("Seconds",duration),field("Enabled",enabled),
    button("Save",async()=>{if(await run("updateItem",{id:item.id,durationSeconds:Number(duration.value),enabled:enabled.checked}))await loadEditor(playlistId)}),
    labeledButton("↑","Move "+item.title+" up",()=>moveTo(i-1),i>0),
    labeledButton("↓","Move "+item.title+" down",()=>moveTo(i+1),i+1<editorItems.length),
    button("Remove",async()=>{if(confirm("Remove this visual from the playlist?")&&await run("removeItem",{id:item.id}))await loadEditor(playlistId)})));
   handle.ondragstart=event=>{draggedItem=item.id;event.dataTransfer.setData("text/plain",item.id);event.dataTransfer.effectAllowed="move"};
   handle.ondragend=()=>{draggedItem=null;editor.querySelectorAll(".studio-drop").forEach(e=>e.classList.remove("studio-drop"))};
   row.ondragover=event=>{if(draggedItem&&draggedItem!==item.id){event.preventDefault();row.classList.add("studio-drop")}};
   row.ondragleave=()=>row.classList.remove("studio-drop");
   row.ondrop=async event=>{
    if(!draggedItem||!editorItems.some(x=>x.id===draggedItem))return;
    event.preventDefault();row.classList.remove("studio-drop");
    const ids=editorItems.map(x=>x.id);const old=ids.indexOf(draggedItem);draggedItem=null;
    if(old===i)return;const [moved]=ids.splice(old,1);ids.splice(i,0,moved);
    if(await run("reorderItems",{playlistId,ids}))await loadEditor(playlistId);
   };
   editor.append(row);
  }
 }
 function serverPanel(){
  body.append(div("venue-program",div("venue-metric",element("small","","WALL"),element("h2","","—"),element("span","venue-state","—"),element("span","hint","—"))));
  const live=body.firstChild.firstChild;live.children[1].id="venueNow";live.children[2].id="venueLink";live.children[3].id="venueMode";
  const grid=div("quick-grid");["stationWall","events","timer","message","specials","birthday","upload","performances","youtube","food","active"].filter(canUse).forEach(key=>{const b=button(titles[key],()=>showNativeModule(key));b.className="quick";grid.append(b)});body.append(grid);updateWallStatus(data||{});
 }
 function setTimer(r){timerSnapshot=r?.timer??null;timerOffset=Date.parse(r?.serverNow||"")-Date.now();if(!Number.isFinite(timerOffset))timerOffset=0}
 function drawTimerState(){
  const view=byId("venueTimerClock");if(!view)return;
  const t=timerSnapshot;if(!t?.active){view.textContent="—";byId("timerStateLabel").textContent="No active timer";return}
  const elapsed=Math.max(0,(t.pausedAt?Date.parse(t.pausedAt):Date.now()+timerOffset)-Date.parse(t.startedAt||"")-(t.accumulatedPausedMs||0));
  const value=t.mode==="stopwatch"?elapsed:Math.max(0,t.durationMs-elapsed);
  const sec=Math.floor(value/1000);view.textContent=Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");byId("timerStateLabel").textContent=(t.label||t.mode)+(t.pausedAt?" · Paused":" · Running");
 }
 function renderTimer(){
  body.replaceChildren();
  const clock=element("div","venue-clock","—");clock.id="venueTimerClock";const label=small("Loading timer…");label.id="timerStateLabel";
  body.append(div("venue-metric",label,clock));
  const mode=choose([["countdown","Countdown"],["stopwatch","Stopwatch"]]),title=input("text","Timer label"),mins=input("number","","5"),secs=input("number","","0");
  mins.min=0;mins.max=720;secs.min=0;secs.max=59;title.maxLength=80;
  body.append(div("venue-form",field("Mode",mode),field("Label",title),field("Minutes",mins),field("Seconds",secs),button("Start on wall",()=>command("start",{mode:mode.value,label:title.value,minutes:Number(mins.value),seconds:Number(secs.value)},"Start this timer on the LED wall?"),true)));
  body.append(div("actions",...["pause","resume","reset","stop"].map(op=>button(op[0].toUpperCase()+op.slice(1),()=>command("control",{action:op},op==="stop"?"Stop the LED wall timer?":"")))));drawTimerState()
 }
 function renderEvents(){
  body.replaceChildren();
  const bucket=choose([["tonight","Tonight"],["tomorrow","Tomorrow"],["weekend","Weekend"],["upcoming","Upcoming"],["search","Search"]],eventBucket);
  const q=input("search","Search event names",eventQuery);
  body.append(div("actions",bucket,q,button("Find",()=>{eventBucket=q.value.trim()?"search":bucket.value;eventQuery=q.value.trim();reload()},true)));
  const list=div("venue-list");if(data?.events?.length) data.events.forEach(e=>list.append(div("venue-list-row",div("",element("strong","",e.title),small([e.dayLabel,e.startLabel,e.coverLabel].filter(Boolean).join(" · "))),element("span","hint",(e.artists||[]).join(", ")))));
  else list.append(small("No events loaded."));body.append(list)
 }
 function activePanel(){
  body.append(div("actions",button("Clear current override",()=>command("cancel",{},"Clear the current temporary wall takeover?"),true)));
  const list=div("venue-list");(data?.items||[]).forEach(e=>list.append(div("venue-list-row",thumb(e.thumbnail_url,e.kind),div("",element("strong","",e.title),small(e.status+" · "+(e.created_by_name||"Staff")+" · "+(e.ends_at?new Date(e.ends_at).toLocaleString():""))),div("actions",button("Extend 15 min",()=>command("extend",{itemId:e.id,durationPreset:15})),button("Remove",()=>command("remove",{itemId:e.id},"Remove "+e.title+" from the wall rotation?"))))));
  if(!data?.items?.length)list.append(small("No active items."));body.append(list)
 }
 function youtubePanel(){
  const url=input("url","https://www.youtube.com/watch?v=…"),title=input("text","Optional title");
  body.append(div("venue-form",field("YouTube link",url),field("Title",title),button("Play on wall",()=>command("play",{url:url.value,title:title.value},"Submit this video to the LED wall?"),true),button("Cancel takeover",()=>command("cancel",{},"Clear the current wall override?"))));
  const seen=new Set();const list=div("venue-list");[...(data?.favorites||[]),...(data?.recent||[])].forEach(v=>{if(seen.has(v.id))return;seen.add(v.id);list.append(div("venue-list-row",thumb(v.thumbnailUrl,"YOUTUBE"),element("strong","",v.title),button("Play",()=>command("play",{url:v.watchUrl,title:v.title},"Play "+v.title+"?"))))});body.append(heading("Recent & favorite videos"),list)
 }
 function performancePanel(){
  body.append(div("actions",button("Pause",()=>command("pause")),button("Resume",()=>command("resume")),button("−30 sec",()=>command("seek",{deltaSeconds:-30})),button("+30 sec",()=>command("seek",{deltaSeconds:30})),button("Mute",()=>command("mute",{muted:true})),button("Unmute",()=>command("mute",{muted:false})),button("Stop",()=>command("stop",{},"Stop performance playback?"))));
  const list=div("venue-list");(data?.performances||[]).forEach(p=>{const b=button("Play on wall",()=>command("play",{recordingRowId:p.id},"Queue "+p.title+" on the LED wall?"),true);b.disabled=p.availability!=="ready";list.append(div("venue-list-row",div("",element("strong","",p.title),small(p.availability)),b))});if(!data?.performances?.length)list.append(small("No published performances found."));body.append(list)
 }
 async function uploadFile(file){
  if(!file||!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>8*1024*1024){note("Select a PNG, JPEG or WebP image smaller than 8 MB.","error");return null}
  const key=module,gen=epoch;
  const grant=await run("prepare",{contentType:file.type});
  if(!grant||epoch!==gen||module!==key)return null;
  const target=safeUrl(grant.uploadUrl);
  if(!target){note("Invalid signed media destination.","error");return null}
  note("Uploading image…");foregroundRevision++;busy=true;panel.classList.add("venue-busy");
  try{
   const form=new FormData();form.append("cacheControl","3600");form.append("",file,"visual");
   const response=await fetch(target,{method:"PUT",headers:{"apikey":grant.publicKey,"x-upsert":"false"},body:form,redirect:"error",credentials:"omit"});
   if(!response.ok)throw Error("Storage upload failed ("+response.status+").");
   if(epoch!==gen||module!==key)return null;
   return grant.storagePath;
  }catch(error){if(epoch===gen)note(error.message,"error");return null}
  finally{busy=false;panel.classList.remove("venue-busy")}
 }
 function uploadPanel(){
  const file=input("file");file.accept="image/png,image/jpeg,image/webp";const title=input("text","Image name");
  const preview=div("venue-file-preview",small("Choose an image from this computer."));
  file.onchange=()=>{const f=file.files?.[0];preview.replaceChildren();if(!f)return;const reader=new FileReader();reader.onload=()=>{const img=element("img");img.alt="Local media preview";img.src=reader.result;preview.append(img)};if(f.size<=8*1024*1024&&file.accept.split(",").includes(f.type))reader.readAsDataURL(f);else preview.append(small("Unsupported or oversized image."))};
  body.append(div("venue-form",field("Image",file),field("Title",title),preview,button("Upload to venue library",async()=>{if(!file.files?.[0])return;const path=await uploadFile(file.files[0]);if(path)await command("save",{storagePath:path,title:title.value.trim()||file.files[0].name})},true)));
  body.append(heading("Uploaded visuals"));
  const list=div("venue-gallery");(data?.items||[]).forEach(e=>list.append(div("visual-card",thumb(e.mediaKind==="image"?e.publicUrl:null,e.mediaKind),div("venue-cue-meta",element("strong","",e.title),button("Take to wall",()=>command("take",{itemId:e.id,durationPreset:15},"Display this upload for 15 minutes?"),true)))));body.append(list)
 }
 function graphicPanel(){
  const title=input("text",module==="birthday"?"Guest name":"Headline"),subtitle=input("text","Optional subtitle"),price=input("text","Price"),kind=choose([["food_special","Food"],["drink_special","Drink"]]),length=duration(),mode=choose([["show_now","Show now"],["add_rotation","Add to rotation"]]);
  title.maxLength=120;subtitle.maxLength=120;price.maxLength=24;
  const canvas=element("canvas","venue-graphic");canvas.width=1280;canvas.height=720;
  function draw(){
   const c=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
   c.fillStyle="#151519";c.fillRect(0,0,w,h);c.fillStyle="#da6939";c.fillRect(0,0,w,16);c.fillRect(0,h-16,w,16);
   c.textAlign="center";c.fillStyle="#f47c3d";c.font="bold 42px sans-serif";c.fillText(module==="birthday"?"HAPPY BIRTHDAY":module==="specials"?kind.value==="drink_special"?"DRINK SPECIAL":"FOOD SPECIAL":"FLOBAMA MUSIC HALL",w/2,138);
   const fit=(s,y,size,color)=>{c.fillStyle=color;let fs=size;do{c.font="bold "+fs+"px sans-serif";if(c.measureText(s).width<w-100)break;fs-=3}while(fs>18);c.fillText(s,w/2,y,w-100)};
   fit(title.value||"YOUR MESSAGE",335,110,"#faf2ea");fit(subtitle.value,445,52,"#d6c9bf");if(module==="specials")fit(price.value,550,64,"#f47c3d");
   c.font="bold 27px sans-serif";c.fillStyle="#c5bbb3";c.fillText("FLOBAMA",w/2,650);
  }
  body.append(div("venue-form",field(module==="birthday"?"Name":"Headline",title),field("Subtitle",subtitle),...(module==="specials"?[field("Category",kind),field("Price",price)]:[]),field("Display duration",length),field("Placement",mode)),canvas);
  [title,subtitle,price,kind].forEach(e=>{e.oninput=draw;e.onchange=draw});draw();
  body.append(button("Publish visual",async()=>{if(!title.value.trim()){note("Enter a headline or name.","error");return}if(!confirm("Publish this graphic to the venue wall?"))return;
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));const path=await uploadFile(blob);if(path)await command("publish",{storagePath:path,title:title.value.trim(),subtitle:subtitle.value.trim(),price:price.value.trim(),kind:kind.value,durationPreset:durationValue(length),mode:mode.value})},true))
 }
 function renderFood(){
  body.replaceChildren();const search=input("search","Find participant",foodQuery);body.append(div("actions",search,button("Search",()=>{foodQuery=search.value.trim().slice(0,75);reload()},true)));
  const board=data?.board;if(!board){body.append(small("Load eligible contacts to begin."));return}
  if(!board.configured)body.append(small("Food challenge integration is not configured."));
  if(board.searchError)body.append(small(board.searchError));
  if(board.activeAttempt){const a=board.activeAttempt;body.append(div("panel",heading(a.participantName),small("Active food challenge"),div("actions",...["pause","resume","restart"].map(action=>button(action,()=>command("control",{action}))),button("Won",()=>command("result",{attemptId:a.id,result:"won"},"Record a winning result?")),button("Lost",()=>command("result",{attemptId:a.id,result:"lost"},"Record a loss?")))))}
  const list=div("venue-list");for(const person of board.contacts||[]){const start=button("Start challenge",()=>{const value=prompt("Countdown in minutes","30");if(value===null)return;const minutes=Number(value);if(Number.isInteger(minutes)&&minutes>0&&minutes<=720)command("start",{contactId:person.contactId,minutes,seconds:0},"Start the food challenge on the wall?")});start.disabled=!person.startEnabled;
   list.append(div("venue-list-row",div("",element("strong","",person.name),small(person.statusLabel)),start))}
  body.append(list)
 }
 function camerasPanel(){
  body.append(small("Registered camera status · PTZ controls and live video are not ported to this desktop workspace yet."));
  const list=div("venue-list");for(const c of data?.sources||[])list.append(div("venue-list-row",div("",element("strong","",c.title),small(c.protocol+(c.supportsPtz?" · PTZ":""))),element("span","venue-state",c.online?"Online":"Offline")));
  if(!data?.sources?.length)list.append(small("No registered sources."));body.append(list)
 }
 function productionPanel(){
  const s=data?.status;body.append(div("venue-metric",element("small","","ECAMM LIVE"),element("h2","",s?.scene||"No scene reported"),small(s?.connectionPhase||"Production runner not reporting"),small(s?.broadcast||"Recording state unknown")));
  if(data?.canControl)body.append(button("Refresh Ecamm",()=>command("refresh")));
  const list=div("venue-list");for(const scene of data?.scenes||[]){const e=button("Switch scene",()=>command("scene",{id:scene.id},"Switch Ecamm scene to "+(scene.label||scene.id)+"?"));e.disabled=!data?.canControl;list.append(div("venue-list-row",element("strong","",scene.label||scene.id),e))}body.append(list)
 }
 function render(){
  frameObserver?.disconnect();frameQueue.length=0;
  body.replaceChildren();
  switch(module){
   case "wall":studioPanel();break;
   case "stationWall":wallPanel();break;
   case "server":serverPanel();break;
   case "events":renderEvents();break;
   case "timer":renderTimer();break;
   case "active":activePanel();break;
   case "youtube":youtubePanel();break;
   case "performances":performancePanel();break;
   case "upload":uploadPanel();break;
   case "message":case "birthday":case "specials":graphicPanel();break;
   case "food":renderFood();break;
   case "cameras":camerasPanel();break;
   case "production":productionPanel();break;
   case "admin":body.append(div("venue-metric",element("h2","",data?.venue||"Venue"),small((data?.account?.name||"")+" · "+(data?.account?.role||""))),heading("Enabled account tools"),small((data?.account?.modules||[]).map(key=>titles[key]||key).join(" · ")),small("Full staff and venue settings management remains on the roadmap."));break;
  }
 }
 setInterval(()=>{if(module==="wall"&&wallTabKey==="live"&&syphonActive){displaySyphon();void pollSyphon()}},400);
 setInterval(()=>{if(module==="timer")drawTimerState();if(module==="wall"&&wallTabKey==="live"&&canUse("wall")){updateProductionStage();updateAdList()}displaySyphon()},250);
 setInterval(()=>{if(["wall","stationWall","server","timer"].includes(module)&&!busy&&canUse(module))void pollVenue()},8000);
 window.venueUI={open,close,check,titles};
})();
