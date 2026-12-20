"use client";
import { useEffect, useRef, useState } from "react";
import { MANAGED_MEDIA_LIMIT } from "@/lib/screens/media-original-file";

const endpoint="/api/screens/media-originals";
type Row={id:string;title:string;ext:string;state:"uploading"|"ready"|"review"|"purging";created_at:string};
const failures:Record<string,string>={
  unavailable:"Private storage isn’t ready. No deletion was confirmed.",
  denied:"You don’t have permission to manage these originals.",
  needs_review:"Deletion couldn’t be verified. The file is locked for review.",
  in_use:"This original is still in use. Nothing was deleted.",
  busy:"This file is already being checked or deleted.",
  unsupported:"This file isn’t eligible for permanent deletion.",
  file_too_large:"Choose a file no larger than 4 MB.",
  invalid:"Check the file and title.",
  unsupported_type:"Choose a PNG, JPG, WebP, or compatible MP4.",
  upload_unverified:"The upload couldn’t be verified. It was not added to the visible library.",
};
const button="min-h-10 rounded-md border px-3 text-sm font-medium disabled:opacity-50";
export function MediaOriginals(){
  const [rows,setRows]=useState<Row[]|null>(null);
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [target,setTarget]=useState<Row|null>(null);
  const [confirmation,setConfirmation]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  const upload=useRef<HTMLFormElement>(null);

  async function read(signal?:AbortSignal){
    try{
      const r=await fetch(endpoint,{cache:"no-store",signal});
      const b=await r.json();
      if(!r.ok || !Array.isArray(b.rows))throw Error(b.status);
      setRows(b.rows);
    }catch(e){
      if(signal?.aborted)return;
      setRows(null);
      setStatus(failures[e instanceof Error?e.message:""]??failures.unavailable);
    }
  }
  useEffect(()=>{const c=new AbortController();void read(c.signal);return ()=>c.abort();},[]);
  useEffect(()=>{
    if(target && !dialog.current?.open)dialog.current?.showModal();
    if(!target && dialog.current?.open)dialog.current.close();
  },[target]);

  async function send(body:FormData|string){
    setBusy(true);setStatus("");
    try{
      const r=await fetch(endpoint,{method:"POST",body,headers:typeof body==="string"?{"Content-Type":"application/json"}:undefined});
      let result="unavailable";
      if(r.status===413)result="file_too_large";
      else {const b=await r.json();if(typeof b.status==="string")result=b.status;}
      if(result==="uploaded"){upload.current?.reset();setStatus("Original uploaded.");}
      else if(result==="deleted" || result==="already_deleted"){setStatus("Original deleted from storage.");}
      else setStatus(failures[result]??"The action couldn’t be verified. Reload before retrying.");
      setTarget(null);setConfirmation("");
      await read();
    }catch{setStatus("Couldn’t verify the result. Reload before retrying.");setTarget(null);setConfirmation("");}
    finally{setBusy(false);}
  }
  return <>
    <div className="text-sm" role="status" aria-live="polite">{status || (rows===null?"Checking private storage…":"")}</div>
    <form ref={upload} className="grid gap-3 rounded-lg border p-4" onSubmit={e=>{
      e.preventDefault();
      if(busy || rows===null)return;
      const data=new FormData(e.currentTarget), file=data.get("file");
      if(!(file instanceof File) || file.size>MANAGED_MEDIA_LIMIT){setStatus(failures.file_too_large);return;}
      void send(data);
    }}>
      <h2 className="font-semibold">Upload an original</h2>
      <label className="text-sm">Title<input name="title" className="mt-1 block w-full rounded-md border bg-background px-2 py-2" required maxLength={120}/></label>
      <label className="text-sm">File (up to 4 MB)<input type="file" name="file" className="mt-1 block max-w-full" accept="image/png,image/jpeg,image/webp,video/mp4" required/></label>
      <button type="submit" className={button+" justify-self-start"} disabled={busy || rows===null}>Upload original</button>
    </form>
    {rows?.length===0 && <p className="text-sm text-muted-foreground">No private originals yet.</p>}
    {(rows?.length??0)>500 && <p className="text-sm text-muted-foreground">Showing the 500 newest private originals.</p>}
    <ul className="divide-y">
      {rows?.slice(0,500).map(row=><li key={row.id} className="flex flex-wrap items-center gap-3 py-3">
        <div className="min-w-32 flex-1 break-words"><p className="font-medium">{row.title}</p><p className="text-xs text-muted-foreground">{row.ext.toUpperCase()}{row.state==="uploading"?" · Upload not verified":row.state!=="ready"?" · Deletion needs review":""}</p></div>
        {row.state==="ready" && <>
          <a target="_blank" rel="noopener noreferrer" className={button+" inline-flex items-center"} href={endpoint+"?preview="+row.id}>Preview</a>
          <button type="button" className={button+" text-destructive"} disabled={busy} onClick={()=>{setConfirmation("");setTarget(row);}}>Delete permanently</button>
        </>}
      </li>)}
    </ul>
    <dialog ref={dialog} className="max-w-md rounded-lg border bg-card p-5 text-card-foreground backdrop:bg-black/60" onCancel={e=>{
      if(busy)e.preventDefault();
      else{setTarget(null);setConfirmation("");}
    }} aria-labelledby="delete-original-title">
      <form className="space-y-3" onSubmit={e=>{e.preventDefault();if(target && confirmation==="DELETE" && !busy)void send(JSON.stringify({id:target.id,confirmation}));}}>
        <h2 id="delete-original-title" className="font-semibold">Permanently delete {target?.title}?</h2>
        <p className="text-sm">This removes the original from FloBama storage and cannot be undone. It doesn’t remove copies already downloaded elsewhere.</p>
        <label className="block text-sm">Type DELETE to confirm
          <input value={confirmation} onChange={e=>setConfirmation(e.target.value)} autoComplete="off" className="mt-1 block w-full rounded-md border bg-background px-2 py-2" />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className={button} disabled={busy} onClick={()=>setTarget(null)}>Cancel</button>
          <button type="submit" className={button+" text-destructive"} disabled={busy || confirmation!=="DELETE"}>{busy?"Checking deletion…":"Delete permanently"}</button>
        </div>
      </form>
    </dialog>
  </>;
}
