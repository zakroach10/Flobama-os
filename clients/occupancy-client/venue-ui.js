/* Bundled operator workspace. No route navigation or remote HTML. All venue
   mutations use the native, authenticated command bridge. */
(() => {
 const byId=id=>document.getElementById(id);
 const panel=byId("venuePanel"), body=byId("venueBody"), status=byId("venueStatus");
 const titles={wall:"LED Wall",server:"Server Station",stationWall:"Approved wall visuals",upload:"Media uploads",cameras:"Cameras",production:"Production",events:"Events",timer:"Timer",message:"Announcements",performances:"Performances",specials:"Food & drink",birthday:"Birthday",food:"Food challenge",youtube:"YouTube",active:"Active wall items",admin:"Venue administration"};
 const reads=new Set(["wall","server","stationWall","upload","cameras","production","events","timer","performances","food","youtube","active","admin"]);
 let module=null,epoch=0,foregroundRevision=0,pollingEpoch=null,busy=false,data=null,selected=null,libraryQuery="",playlistId="",editorItems=[],eventBucket="upcoming",eventQuery="",foodQuery="",timerSnapshot=null,timerOffset=0;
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
 const thumb=(url,label)=>{const frame=div("venue-thumb",element("span","media-placeholder",label||"MEDIA"));const src=safeUrl(url);if(src){const img=element("img");img.alt=label||"Visual preview";img.loading="lazy";img.referrerPolicy="no-referrer";img.onload=()=>frame.replaceChildren(img);img.onerror=()=>{};img.src=src;}return frame};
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
   if(!options.quiet)note(options.read?"Connected · venue data loaded":(result.commandId?"Command queued · awaiting runner":("Server accepted · "+(result.message||"Saved in FloBama OS"))),"ok");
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
  epoch++;module=key;data=null;selected=null;libraryQuery="";playlistId="";editorItems=[];timerSnapshot=null;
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
 function close(){module=null;epoch++;data=null;selected=null;timerSnapshot=null;body.replaceChildren();panel.hidden=true;note("")}
 function check(actor){
  if(module&&!actor?.modules?.includes(module)){close();showPage("dashboard")}
 }
 byId("venueRefresh").onclick=()=>reload();
 function updateWallStatus(d){
  const w=d.wall,p=d.playback;
  if(byId("venueNow"))byId("venueNow").textContent=w?.currentlyPlaying||"No active scene reported";
  if(byId("venueLink")){byId("venueLink").textContent=w?.connected?"Booth runner reported online":"Booth runner not reporting";byId("venueLink").dataset.kind=w?.connected?"ok":"error"}
  if(byId("venueMode"))byId("venueMode").textContent=w?.protectedMode?"Protected artist / interactive mode":w?.activationSource==="server_override"?"Temporary override":p?.mode==="playlist"?"Playlist rotation":p?.mode==="scene"?"Single scene":"Idle / unknown";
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
 function wallPanel(){
  const now=div("venue-program");
  const live=div("venue-metric",element("small","","VENUE STATE"),element("h2","","—"),element("span","venue-state","—"),element("span","hint","—"));
  live.children[1].id="venueNow";live.children[2].id="venueLink";live.children[3].id="venueMode";
  const picked=div("venue-metric",element("small","","PREVIEW / TAKE"),div("preview-slot",small("Choose a visual below to preview.")));
  picked.children[1].id="venuePreview";
  now.append(live,picked);body.append(now);
  body.append(div("actions",button(module==="wall"?"Activate house playlist":"Return to house rotation",()=>command("resume",{},"Activate the default house playlist?"),true),button("Refresh venue state",()=>reload()),...(module==="wall"&&data?.canConfigure?[button("Create runner pairing code",async()=>{if(!confirm("Create a new LED runner pairing code? This does not change playback."))return;const r=await run("pair");if(r){note("Pairing code: "+r.pairingCode+" · valid for 10 minutes","ok");byId("runnerPairCode").value=r.pairingCode||""}})]:[])));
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
   button("TAKE TO WALL",()=>command("scene",{sceneId:s.id},"Set "+s.title+" as the venue's active LED wall visual?"),true));
  }
  search.oninput=renderGallery;body.append(search,gallery);renderGallery();renderPreview();
  body.append(heading("Playlists"));
  const list=div("venue-list");
  (data?.playlists||[]).forEach(p=>list.append(div("venue-list-row",div("",element("strong","",p.name),small(p.id===data.defaultPlaylistId?"House rotation":"Saved playlist")),div("actions",button("Activate",()=>command("playlist",{playlistId:p.id},"Activate "+p.name+" on the wall?"),true),...(module==="wall"&&data.canConfigure?[button("Edit queue",()=>loadEditor(p.id))]:[])))));
  if(!data?.playlists?.length)list.append(small("No playlists found."));body.append(list);
  if(module==="wall"&&data?.canConfigure){
   const name=input("text","New playlist name");name.maxLength=120;
   body.append(div("actions",name,button("Create playlist",async()=>{if(!name.value.trim())return;await command("createPlaylist",{name:name.value.trim()})})));
   const editor=div("panel");editor.id="playlistEditor";editor.hidden=true;body.append(editor);
   if(playlistId)loadEditor(playlistId);
  }
  updateWallStatus(data||{});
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
   const move=async delta=>{const next=i+delta;if(next<0||next>=editorItems.length)return;const ids=editorItems.map(x=>x.id);[ids[i],ids[next]]=[ids[next],ids[i]];if(await run("reorderItems",{playlistId,ids}))await loadEditor(playlistId)};
   editor.append(div("venue-list-row",element("strong","",item.title),div("actions",field("Seconds",duration),field("Enabled",enabled),button("Save",async()=>{if(await run("updateItem",{id:item.id,durationSeconds:Number(duration.value),enabled:enabled.checked}))await loadEditor(playlistId)}),button("↑",()=>move(-1)),button("↓",()=>move(1)),button("Remove",async()=>{if(confirm("Remove this visual from the playlist?")&&await run("removeItem",{id:item.id}))await loadEditor(playlistId)}))));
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
  body.replaceChildren();
  switch(module){
   case "wall":case "stationWall":wallPanel();break;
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
 setInterval(()=>{if(module==="timer")drawTimerState()},250);
 setInterval(()=>{if(["wall","stationWall","server","timer"].includes(module)&&!busy&&canUse(module))void pollVenue()},8000);
 window.venueUI={open,close,check,titles};
})();
