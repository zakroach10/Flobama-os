(() => {
  const $=(id)=>document.getElementById(id), ids=[0,1];
  let running=false,pending=false,generation=0,feeds=[],sceneList=[],displayed=[null,null],sourceRequested=[null,null];
  const say=(msg)=>{$("stageStatus").textContent=msg??"";};
  const post=async(action,data={})=>{
    try {
      const response=await fetch("control",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...data})});
      return await response.json();
    }catch{return {ok:false,message:"Local Stage Director is not reachable."};}
  };
  const update=()=>{
    const mapping=ids.map(i=>$("stageScene"+i).value);
    for(const i of ids){
      $("stageTake"+i).disabled=pending||!running||!$("stageMapping").checked||!$("stageOffAir").checked
        ||mapping.some(id=>!id)||mapping[0]===mapping[1]||feeds.length!==2||feeds.some(f=>!f.frameId)
        ||Boolean(feeds[i]?.lock&&feeds[i].lock.status!=="locked");
    }
    $("stageStart").disabled=pending||running;
    for(const i of ids){$("stageSource"+i).disabled=running||pending;$("stageChoice"+i).disabled=running||pending;}
    $("stageStop").disabled=!running&&!pending;
  };
  function display(i, f){
    const img=$("stageFeed"+i), marking=$("stagePoint"+i);
    if(!f?.frameId){
      img.hidden=true;img.removeAttribute("src");sourceRequested[i]=null;displayed[i]=null;marking.hidden=true;
    } else if (sourceRequested[i]!==f.frameId) {
      sourceRequested[i]=f.frameId;
      const run=generation, next=new Image();
      next.onload=()=>{
        if(!running||run!==generation||sourceRequested[i]!==f.frameId)return;
        img.src=next.src;img.hidden=false;displayed[i]=f.frameId;
        const lock=f.lock;
        marking.hidden=!lock||lock.status==="lost";
        if(lock){marking.dataset.lock=lock.status;marking.style.left=lock.target.x*100+"%";marking.style.top=lock.target.y*100+"%";}
      };
      next.src="stage-frame/"+f.frameId;
    }
    $("stageLabel"+i).textContent=(f?.status??"Preview off")+(f?.lock?({locked:" · Performer locked",holding:" · Holding lock",lost:" · Lock lost, tap to reacquire"}[f.lock.status]??""):"");
  }
  async function poll(run) {
    if(!running||run!==generation)return;
    if(document.hidden||$("stagePanel").hidden){void stop();return;}
    try{
      const r=await fetch("stage-state",{cache:"no-store"});
      const next=r.ok?(await r.json()).feeds:[];
      if(!running||run!==generation)return;
      if(!Array.isArray(next)||next.length!==2){await stop();say("Rehearsal ended. Start preview again.");return;}
      feeds=next;ids.forEach(i=>display(i,feeds[i]));update();
    }catch{if(run===generation){await stop();say("Preview connection lost.");}return;}
    window.setTimeout(()=>void poll(run),180);
  }
  async function stop(){
    const wasActive=running||pending;
    generation++;running=false;pending=false;feeds=[];
    ids.forEach(i=>display(i,null));update();
    if(wasActive)await post("stageStop");
  }
  window.stageUI={stop};
  $("stageDiscover").onclick=async()=>{
    $("stageDiscover").disabled=true;
    say("Finding local NDI feeds…");
    try{
      const bridge=window.webkit?.messageHandlers?.stageLocalNetwork;
      if(bridge){
        say("Checking Local Network access. If macOS asks, choose Allow.");
        const result=await bridge.postMessage("check").catch(()=>({state:"unknown"}));
        if(result?.state==="not-allowed"){
          say("macOS hasn’t allowed Local Network access. Turn on FloBama OS in System Settings → Privacy & Security → Local Network, then try again.");
          return;
        }
        if(result?.state==="restricted"||result?.state==="busy"){
          say("Bring the FloBama OS window to the front and try Find NDI feeds again.");
          return;
        }
        say("Finding local NDI feeds…");
      }
      const r=await post("stageDiscover");
      if(r.ok&&Array.isArray(r.sources)){
        for(const i of ids){
          const chooser=$("stageChoice"+i), prior=$("stageSource"+i).value;
          chooser.replaceChildren(new Option("Choose a discovered feed",""),...r.sources.map(s=>new Option(s,s)));
          if(r.sources.includes(prior))chooser.value=prior;
        }
      }
      say(r.message);
    }finally{$("stageDiscover").disabled=false;}
  };
  $("stageStart").onclick=async()=>{
    if(!$("stageOffAir").checked){say("Confirm the booth is off-air first.");return;}
    const run=++generation;pending=true;update();
    const r=await post("stageStart",{sources:ids.map(i=>$("stageSource"+i).value),confirmation:"OFF_AIR_REHEARSAL"});
    if(run!==generation){if(r.ok)await post("stageStop");return;}
    pending=false;running=r.ok;say(r.message);update();if(r.ok)void poll(run);
  };
  $("stageStop").onclick=()=>void stop();
  $("stageReadScenes").onclick=async()=>{
    const r=await post("stageScenes");if(!r.ok){say(r.message);return;}
    $("stageMapping").checked=false;sceneList=r.scenes;
    for(const i of ids){
      const sel=$("stageScene"+i), prior=sel.value;
      sel.replaceChildren(new Option("Choose scene",""),...sceneList.map(s=>new Option(s.label,s.id)));
      if(sceneList.some(s=>s.id===prior))sel.value=prior;
    }
    $("stageCurrent").textContent="Ecamm preview scene: "+(sceneList.find(s=>s.id===r.current)?.label??"unknown");
    say("Map each camera to its matching scene.");update();
  };
  for(const i of ids){
    $("stageChoice"+i).onchange=()=>{
      const chosen=$("stageChoice"+i).value;
      if(chosen){
        const other=$("stageSource"+(1-i)).value;
        if(other===chosen){$("stageChoice"+i).value="";say("Choose a different feed for each camera.");return;}
        $("stageSource"+i).value=chosen;
        $("stageMapping").checked=false;update();
      }
    };
    $("stageSource"+i).oninput=()=>{$("stageChoice"+i).value=$("stageSource"+i).value;$("stageMapping").checked=false;update();};
    $("stageScene"+i).onchange=()=>{$("stageMapping").checked=false;update();};
    $("stageFeed"+i).onclick=async(e)=>{
      const box=e.currentTarget.getBoundingClientRect();
      const r=await post("stageLock",{index:i,frameId:displayed[i],x:(e.clientX-box.left)/box.width,y:(e.clientY-box.top)/box.height});
      if(running)say(r.message);
    };
    $("stageTake"+i).onclick=async()=>{
      pending=true;update();
      const r=await post("stageTake",{index:i,mapping:ids.map(n=>$("stageScene"+n).value),confirmation:"OFF_AIR_SCENE_MAPPING"});
      pending=false;update();say(r.message);
    };
  }
  $("stageMapping").onchange=update;
  $("stageOffAir").onchange=()=>{if(!$("stageOffAir").checked)void stop();update();};
  document.addEventListener("visibilitychange",()=>{if(document.hidden)void stop();});
  window.addEventListener("pagehide",()=>void stop());
  update();
})();
