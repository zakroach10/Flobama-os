"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createOccupancyClientToken, disableOccupancy, requestOccupancyScan, saveOccupancySettings } from "@/actions/occupancy";
import type { Database } from "@/lib/database.types";
import { MAX_SCAN_ZONES, addTaughtZones, type Zone } from "@/lib/occupancy/schema";
type Settings = Database["public"]["Tables"]["occupancy_settings"]["Row"];
type Scan = Database["public"]["Tables"]["occupancy_scans"]["Row"];
const inputClass="w-full rounded-md border bg-background px-3 py-2 text-sm";
const buttonClass="rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-40";
const primaryClass="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40";

export function OccupancyWorkspace({settings,history,cameras,zones,canConfigure,draftPreset,taught=[]}:{
  settings: Settings|null; history:Scan[]; zones:Zone[]; canConfigure:boolean; draftPreset?:number|null; taught?:Array<{preset:number;label:string}>;
  cameras:{source_key:string; title:string; connection_target:string|null}[];
}) {
  const router=useRouter();
  const [pending,startTransition]=useTransition();
  const [message,setMessage]=useState("");
  const [token,setToken]=useState("");
  const [enabled,setEnabled]=useState(settings?.enabled??false);
  const [automatic,setAutomatic]=useState(settings?.automatic??false);
  const [interval,setInterval]=useState(settings?.interval_minutes??5);
  const [source,setSource]=useState(settings?.camera_source_key??"");
  const [home,setHome]=useState(settings?.return_preset??1);
  const [calibrated,setCalibrated]=useState(settings?.calibrated??false);
  const [shots,setShots]=useState<Zone[]>(zones.length||taught.length?zones:[{label:"Zone 1",preset:1,left:0,right:1},{label:"Zone 2",preset:2,left:0,right:1}]);
  const [draftHandled,setDraftHandled]=useState(false);
  const [taughtApplied,setTaughtApplied]=useState(false);
  const [loadedRevision]=useState(settings?.updated_at);
  const canUseTaught=source===settings?.camera_source_key&&!settings?.enabled;
  const newTaught=taught.filter(z=>!shots.some(old=>old.preset===z.preset));
  function useTaught(replace:boolean){
    if(!canUseTaught||taughtApplied||!newTaught.length)return;
    if(replace&&(taught.length<2||!window.confirm("Replace the scan zone list with these captured views? This does not erase any camera presets.")))return;
    const next=addTaughtZones(replace?[]:shots,replace?taught:newTaught);
    if(next.length>MAX_SCAN_ZONES)return;
    setShots(next);setEnabled(false);setCalibrated(false);setTaughtApplied(true);
  }
  const existingDraft=shots.findIndex(z=>z.preset===draftPreset);
  function useCameraSlot() {
    if(draftPreset==null)return;
    if(existingDraft<0){
      if(shots.length>=MAX_SCAN_ZONES)return;
      const seed=`Preset ${draftPreset}`;
      let label=seed;for(let i=2;shots.some(z=>z.label.toLowerCase()===label.toLowerCase());i++)label=`${seed} (${i})`;
      setShots(old=>[...old,{label,preset:draftPreset,left:0,right:1}]);
    }
    setCalibrated(false);setDraftHandled(true);
  }
  function moveZone(i:number,offset:number){
    setShots(old=>{const j=i+offset;if(j<0||j>=old.length)return old;const next=[...old];[next[i],next[j]]=[next[j],next[i]];return next;});
    setCalibrated(false);
  }
  const latest=history[0];
  const lastSeen=settings?.last_seen_at;
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    const id=window.setInterval(()=>{setNow(Date.now());router.refresh();},5000);
    return ()=>window.clearInterval(id);
  },[router]);
  const online=Boolean(lastSeen && now-Date.parse(lastSeen)<10000);
  const stale=!latest || now-Date.parse(latest.captured_at)>(settings?.interval_minutes??5)*60_000+60_000;
  const status=!settings?.enabled?"Disabled":!online?"Client offline":settings.client_status;
  function run(action:()=>Promise<{ok:boolean;message:string;token?:string}>) {
    startTransition(async()=>{
      try {
        const result=await action();
        setMessage(result.message);
        if(result.token) {setToken(result.token);setEnabled(false);}
        router.refresh();
      } catch { setMessage("Operation failed. Check your connection and retry."); }
    });
  }
  function editShot(index:number,patch:Partial<Zone>) {
    setShots(old=>old.map((shot,i)=>i===index?{...shot,...patch}:shot));setCalibrated(false);
  }
  function save() {
    run(()=>saveOccupancySettings({enabled,automatic,intervalMinutes:interval,sourceKey:source,zones:shots,returnPreset:home,calibrated,...(taughtApplied?{expectedRevision:loadedRevision}:{})}));
  }
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><Link href="/cameras" className="text-sm text-muted-foreground">← Cameras</Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Live occupancy</h1>
      <p className="text-sm text-muted-foreground">Pan-and-zoom attendance estimates from the dedicated local Mac client.</p></div>
      <div className="flex flex-wrap gap-2">
        {canConfigure&&<a href="/downloads/FloBama-OS-Mac.zip" download="FloBama-OS-Mac.zip" className={buttonClass}>Download FloBama OS for Mac (.zip)</a>}
        <button type="button" className={primaryClass} disabled={pending||!settings?.enabled||!online||!!settings.active_run} onClick={()=>run(requestOccupancyScan)}>Scan now</button>
      </div>
    </header>
    <section className="grid gap-4 sm:grid-cols-3">
      <div className="rounded-xl border bg-card p-5"><div className="text-sm text-muted-foreground">Latest estimate</div><div className="mt-2 text-4xl font-semibold tabular-nums">{latest?.total??"—"}</div><div className="mt-2 text-xs text-muted-foreground">{latest ? `${stale?"Stale · ":""}${new Date(latest.captured_at).toLocaleString()}`:"No completed scans"}</div></div>
      <div className="rounded-xl border bg-card p-5"><div className="text-sm text-muted-foreground">Client status</div><p className="mt-3 font-medium">{status}</p><p className="mt-2 text-xs text-muted-foreground">{online?"Heartbeat received":"Waiting for Mac client"}</p></div>
      <div className="rounded-xl border bg-card p-5"><div className="text-sm text-muted-foreground">Peak of last 30 scans</div><div className="mt-2 text-4xl font-semibold tabular-nums">{history.length?Math.max(...history.map(x=>x.total)):"—"}</div><p className="mt-2 text-xs text-muted-foreground">Includes visible staff and guests</p></div>
    </section>
    <p className="text-sm text-muted-foreground">Estimates only. Not a fire-code or official capacity count. No photos or video are uploaded.</p>
    {message&&<p role="status" className="rounded-lg border bg-muted p-3 text-sm">{message}</p>}
    {canConfigure&&<section className="space-y-5 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Scan settings</h2><button type="button" className={buttonClass} disabled={pending||!settings?.enabled} onClick={()=>{setEnabled(false);run(disableOccupancy);}}>Disable all scans</button></div>
      <div className="flex flex-wrap gap-5 text-sm">
        <label className="flex gap-2"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} disabled={taughtApplied}/> Enable scans</label>
        <label className="flex gap-2"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/> Automatic scans</label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm">NDI PTZ camera<select className={inputClass} value={source} onChange={e=>{setSource(e.target.value);setCalibrated(false);}}><option value="">Select camera</option>{cameras.map(c=><option key={c.source_key} value={c.source_key}>{c.title} · {c.connection_target||"No NDI name"}</option>)}</select></label>
        <label className="space-y-1 text-sm">Minutes between scans<input type="number" min="1" max="60" className={inputClass} value={interval} onChange={e=>setInterval(Number(e.target.value))}/></label>
      </div>
      <div className="space-y-3">
        <h3 className="font-medium">Two to six calibrated pan-and-zoom presets</h3>
        <p className="text-xs text-muted-foreground">Save pan, tilt, and optical zoom together for each room zone. Use closer presets for distant seating so people are large enough for detection. List zones in sweep order. Each physical area belongs to one zone; the count boundaries below are percentages of that saved view’s width.</p>
        {canUseTaught&&newTaught.length>0&&!taughtApplied&&<div className="space-y-2 rounded-md border p-3 text-sm">
          <p className="font-medium">Captured in Camera Setup, in this order</p>
          <ol className="list-decimal pl-5">{newTaught.map(z=><li key={z.preset}>{z.label}</li>)}</ol>
          <p className="text-muted-foreground">Check coverage, screen exclusions, and the safe return view before saving. Scans stay off until you enable them separately.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} disabled={shots.length+newTaught.length>MAX_SCAN_ZONES} onClick={()=>useTaught(false)}>Add captured zones</button>
            <button type="button" className={buttonClass} disabled={taught.length<2||shots.length===0} onClick={()=>useTaught(true)}>Replace zone list</button>
          </div>
        </div>}
        {taughtApplied&&<p className="text-sm">Review boundaries and TV/projector exclusions, then save the new sweep. To enable scans, reopen this page after saving.</p>}
        {draftPreset!=null&&!draftHandled&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>Camera Setup selected preset {draftPreset}. {existingDraft>=0?`It already belongs to ${shots[existingDraft].label}. Verify its boundaries again after reframing.`:"Add it as a draft zone, then review and save settings."}</span>
          <button type="button" className={buttonClass} onClick={useCameraSlot} disabled={existingDraft<0&&shots.length>=MAX_SCAN_ZONES}>{existingDraft>=0?"Review existing zone":"Add as a scan zone"}</button>
        </div>}
        {shots.map((shot,i)=><div key={i} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-4">
          <div className="flex items-center justify-between gap-2 sm:col-span-4"><strong className="text-sm">Step {i+1}</strong>
            <div className="flex flex-wrap gap-1"><button type="button" className={buttonClass} disabled={i===0} onClick={()=>moveZone(i,-1)}>Move earlier</button>
            <button type="button" className={buttonClass} disabled={i===shots.length-1} onClick={()=>moveZone(i,1)}>Move later</button>
            <button type="button" className={buttonClass} disabled={shots.length<=2} onClick={()=>{setShots(old=>old.filter((_,j)=>i!==j));setCalibrated(false);}}>Remove zone</button></div>
          </div>
          <label className="text-xs">Zone name<input className={inputClass} maxLength={40} value={shot.label} onChange={e=>editShot(i,{label:e.target.value})}/></label>
          <label className="text-xs">Preset ID<input type="number" min="0" max="99" className={inputClass} value={shot.preset} onChange={e=>editShot(i,{preset:Number(e.target.value)})}/></label>
          <label className="text-xs">Count from (%)<input type="number" min="0" max="100" className={inputClass} value={Math.round(shot.left*100)} onChange={e=>editShot(i,{left:Number(e.target.value)/100})}/></label>
          <label className="text-xs">Count to (%)<input type="number" min="0" max="100" className={inputClass} value={Math.round(shot.right*100)} onChange={e=>editShot(i,{right:Number(e.target.value)/100})}/></label>
          <div className="space-y-2 border-t pt-2 sm:col-span-4">
            <p className="text-xs text-muted-foreground">Exclude projector and TV pictures. Box edges are percentages of this preset’s whole image, from the top left. Keep boxes tight; a person inside a box won’t count.</p>
            {(shot.screenMasks??[]).map((mask,j)=><div key={j} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-5">
              {(["left","top","right","bottom"] as const).map(edge=><label key={edge} className="text-xs capitalize">{edge} (%)<input className={inputClass} type="number" min="0" max="100" value={Math.round(mask[edge]*100)} onChange={e=>editShot(i,{screenMasks:(shot.screenMasks??[]).map((m,k)=>j===k?{...m,[edge]:Number(e.target.value)/100}:m)})}/></label>)}
              <button type="button" className={buttonClass} onClick={()=>editShot(i,{screenMasks:(shot.screenMasks??[]).filter((_,k)=>j!==k)})}>Remove box</button>
            </div>)}
            <button type="button" className={buttonClass} disabled={(shot.screenMasks?.length??0)>=8} onClick={()=>editShot(i,{screenMasks:[...(shot.screenMasks??[]),{left:.35,top:.05,right:.65,bottom:.3}]})}>Add screen exclusion</button>
          </div>
        </div>)}
        <div className="flex gap-2">
          <button type="button" className={buttonClass} disabled={shots.length>=MAX_SCAN_ZONES} onClick={()=>{setCalibrated(false);setShots(old=>[...old,{label:`Zone ${old.length+1}`,preset:Array.from({length:100},(_,id)=>id).find(id=>id!==home&&!old.some(z=>z.preset===id))??0,left:0,right:1}]);}}>Add zone</button>
        </div>
        <label className="block max-w-xs space-y-1 text-sm">Safe return preset<input className={inputClass} type="number" min="0" max="99" value={home} onChange={e=>{setHome(Number(e.target.value));setCalibrated(false);}}/></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={calibrated} onChange={e=>setCalibrated(e.target.checked)}/> I verified the presets, return position, and non-overlapping count boundaries at the venue.</label>
      </div>
      <div className="rounded-lg border p-3 text-sm space-y-1"><p className="font-medium">Manually pause before recording</p><p className="text-muted-foreground">The new Mac app does not pause scans based on Ecamm. Use Disable Scans on the Mac before recording or going live and wait for any movement already sent to finish. Camera control conflicts still cancel scans without sending a return command.</p></div>
      <button type="button" className={primaryClass} disabled={pending} onClick={save}>Save settings</button>
    </section>}
    {canConfigure&&<section className="space-y-3 rounded-xl border bg-card p-5">
      <h2 className="text-lg font-semibold">Dedicated Mac client</h2>
      <p className="text-sm text-muted-foreground">Download and unzip the new FloBama Occupancy app on the Mac Studio, then double-click the app. Its first-launch setup checks macOS development tools and the official NDI SDK, builds the local camera helper, and prompts for the site address and the client token below.</p>
      <p className="text-sm text-muted-foreground">Use its desktop window to start a live NDI view with moving person-detection dots and a live camera count. Guarded PTZ scans retain completed zone counts separately as the camera pans. No zones are needed for a single-camera live view. Images stay on the Mac; standalone Live AI still pauses on confirmed Ecamm activity.</p>
      <p className="text-sm text-muted-foreground">Generating a new token revokes the previous one and disables scans. Install the <a href="https://ndi.video/for-developers/ndi-sdk/" target="_blank" rel="noreferrer" className="underline underline-offset-2">official NDI SDK</a> if first-launch setup requests it.</p>
      <button type="button" className={buttonClass} disabled={pending} onClick={()=>run(createOccupancyClientToken)}>Generate / rotate client token</button>
      {token&&<div className="space-y-2"><label className="text-sm">Copy this token now; it will not be shown again<input readOnly value={token} className={inputClass}/></label><button type="button" className={buttonClass} onClick={()=>void navigator.clipboard.writeText(token).then(()=>setMessage("Token copied.")).catch(()=>setMessage("Select and copy the token manually."))}>Copy token</button></div>}
    </section>}
    <section className="rounded-xl border bg-card p-5">
      <h2 className="mb-3 text-lg font-semibold">Recent scans</h2>
      {history.length?<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Completed</th><th className="p-2">Estimate</th><th className="p-2">Zone counts</th></tr></thead><tbody>{history.map(scan=><tr key={scan.id} className="border-b last:border-0"><td className="p-2 whitespace-nowrap">{new Date(scan.captured_at).toLocaleString()}</td><td className="p-2 font-medium tabular-nums">{scan.total}</td><td className="p-2">{Array.isArray(scan.zones)?scan.zones.map(zone=>typeof zone==="object"&&zone!==null&&!Array.isArray(zone)?`${zone.label}: ${zone.count}`:"").join(" · "):"—"}</td></tr>)}</tbody></table></div>:<p className="text-sm text-muted-foreground">Successful scans will appear here.</p>}
    </section>
  </div>;
}
