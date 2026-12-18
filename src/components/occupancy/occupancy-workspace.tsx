"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createOccupancyClientToken, disableOccupancy, requestOccupancyScan, saveOccupancySettings } from "@/actions/occupancy";
import type { Database } from "@/lib/database.types";
import type { Zone } from "@/lib/occupancy/schema";
type Settings = Database["public"]["Tables"]["occupancy_settings"]["Row"];
type Scan = Database["public"]["Tables"]["occupancy_scans"]["Row"];
const inputClass="w-full rounded-md border bg-background px-3 py-2 text-sm";
const buttonClass="rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-40";
const primaryClass="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40";

export function OccupancyWorkspace({settings,history,cameras,ecamm,zones,canConfigure}:{
  settings: Settings|null; history:Scan[]; zones:Zone[]; canConfigure:boolean;
  cameras:{source_key:string; title:string; connection_target:string|null}[];
  ecamm:{device_id:string; ecamm_hostname:string|null; ecamm_host:string|null; reported_at:string}[];
}) {
  const router=useRouter();
  const [pending,startTransition]=useTransition();
  const [message,setMessage]=useState("");
  const [token,setToken]=useState("");
  const [enabled,setEnabled]=useState(settings?.enabled??false);
  const [automatic,setAutomatic]=useState(settings?.automatic??false);
  const [interval,setInterval]=useState(settings?.interval_minutes??5);
  const [source,setSource]=useState(settings?.camera_source_key??"");
  const [runner,setRunner]=useState(settings?.ecamm_device_id??"");
  const [home,setHome]=useState(settings?.return_preset??1);
  const [calibrated,setCalibrated]=useState(settings?.calibrated??false);
  const [shots,setShots]=useState<Zone[]>(zones.length?zones:[{label:"Wide shot 1",preset:1,left:0,right:1},{label:"Wide shot 2",preset:2,left:0,right:1}]);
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
    run(()=>saveOccupancySettings({enabled,automatic,intervalMinutes:interval,sourceKey:source,ecammDeviceId:runner,zones:shots,returnPreset:home,calibrated}));
  }
  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><Link href="/cameras" className="text-sm text-muted-foreground">← Cameras</Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Live occupancy</h1>
      <p className="text-sm text-muted-foreground">Wide-shot attendance estimates from the dedicated local Mac client.</p></div>
      <div className="flex flex-wrap gap-2">
        {canConfigure&&<a href="/downloads/FloBama-Occupancy-Client.zip?release=0.3.1" download="FloBama-Occupancy-Client.zip" className={buttonClass}>Download FloBama Occupancy 0.3.1 (.zip)</a>}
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
        <label className="flex gap-2"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Enable scans</label>
        <label className="flex gap-2"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/> Automatic scans</label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm">NDI PTZ camera<select className={inputClass} value={source} onChange={e=>{setSource(e.target.value);setCalibrated(false);}}><option value="">Select camera</option>{cameras.map(c=><option key={c.source_key} value={c.source_key}>{c.title} · {c.connection_target||"No NDI name"}</option>)}</select></label>
        <label className="space-y-1 text-sm">Ecamm local runner<select className={inputClass} value={runner} onChange={e=>{setRunner(e.target.value);setCalibrated(false);}}><option value="">Select runner</option>{ecamm.map(r=><option key={r.device_id} value={r.device_id}>{r.ecamm_hostname||r.ecamm_host||r.device_id}</option>)}</select></label>
        <label className="space-y-1 text-sm">Minutes between scans<input type="number" min="1" max="60" className={inputClass} value={interval} onChange={e=>setInterval(Number(e.target.value))}/></label>
      </div>
      <div className="space-y-3">
        <h3 className="font-medium">Two or three wide presets</h3>
        <p className="text-xs text-muted-foreground">Assign each physical area to only one shot. Left/right boundaries are percentages of image width; calibrate overlapping views in person. Presets must already exist on the camera.</p>
        {shots.map((shot,i)=><div key={i} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-4">
          <label className="text-xs">Zone name<input className={inputClass} maxLength={40} value={shot.label} onChange={e=>editShot(i,{label:e.target.value})}/></label>
          <label className="text-xs">Preset ID<input type="number" min="0" max="99" className={inputClass} value={shot.preset} onChange={e=>editShot(i,{preset:Number(e.target.value)})}/></label>
          <label className="text-xs">Count from (%)<input type="number" min="0" max="100" className={inputClass} value={Math.round(shot.left*100)} onChange={e=>editShot(i,{left:Number(e.target.value)/100})}/></label>
          <label className="text-xs">Count to (%)<input type="number" min="0" max="100" className={inputClass} value={Math.round(shot.right*100)} onChange={e=>editShot(i,{right:Number(e.target.value)/100})}/></label>
        </div>)}
        <button type="button" className={buttonClass} onClick={()=>{setCalibrated(false);setShots(old=>old.length===2?[...old,{label:"Wide shot 3",preset:3,left:0,right:1}]:old.slice(0,2));}}>{shots.length===2?"Add third shot":"Remove third shot"}</button>
        <label className="block max-w-xs space-y-1 text-sm">Safe return preset<input className={inputClass} type="number" min="0" max="99" value={home} onChange={e=>{setHome(Number(e.target.value));setCalibrated(false);}}/></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={calibrated} onChange={e=>setCalibrated(e.target.checked)}/> I verified the presets, return position, and non-overlapping count boundaries at the venue.</label>
      </div>
      <div className="rounded-lg border p-3 text-sm space-y-1"><p className="font-medium">Mandatory production protection</p><p className="text-muted-foreground">Scans require a fresh idle Ecamm report, no camera control leases or recent commands, and a locally armed client with external PTZ controllers isolated. Unknown status blocks movement. Operator takeover cancels a scan without restoring the preset.</p></div>
      <button type="button" className={primaryClass} disabled={pending} onClick={save}>Save settings</button>
    </section>}
    {canConfigure&&<section className="space-y-3 rounded-xl border bg-card p-5">
      <h2 className="text-lg font-semibold">Dedicated Mac client</h2>
      <p className="text-sm text-muted-foreground">Download and unzip the new FloBama Occupancy app on the Mac Studio, then double-click the app. Its first-launch setup checks macOS development tools and the official NDI SDK, builds the local camera helper, and prompts for the site address and the client token below.</p>
      <p className="text-sm text-muted-foreground">Use its desktop window to start a live NDI view with moving person-detection dots and a live camera count. Guarded PTZ scans retain completed zone counts separately as the camera pans. No zones are needed for a single-camera live view. Images stay on the Mac; live AI pauses during Ecamm recording or unverified status.</p>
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
