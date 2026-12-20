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
const button="min-h-11 max-w-full rounded-md border px-3 py-1 text-center text-sm font-medium wrap-anywhere disabled:opacity-50";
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
    <form ref={upload} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border p-3 sm:p-4" onSubmit={e=>{
      e.preventDefault();
      if(busy || rows===null)return;
      const data=new FormData(e.currentTarget), file=data.get("file");
      if(!(file instanceof File) || file.size>MANAGED_MEDIA_LIMIT){setStatus(failures.file_too_large);return;}
      void send(data);
    }}>
      <h2 className="font-semibold">Upload an original</h2>
      <label className="text-sm">Title<input name="title" className="mt-1 block min-h-11 w-full min-w-0 rounded-md border bg-background px-2 py-2 text-base sm:text-sm" required maxLength={120}/></label>
      <label className="text-sm">File (up to 4 MB)<input type="file" name="file" className="mt-1 block min-h-11 w-full min-w-0 max-w-full text-base file:mr-2 file:min-h-10 sm:text-sm" accept="image/png,image/jpeg,image/webp,video/mp4" required/></label>
      <button type="submit" className={button+" justify-self-start"} disabled={busy || rows===null}>Upload original</button>
    </form>
    {rows?.length===0 && <p className="text-sm text-muted-foreground">No private originals yet.</p>}
    {(rows?.length??0)>500 && <p className="text-sm text-muted-foreground">Showing the 500 newest private originals.</p>}
    <ul className="divide-y">
      {rows?.slice(0,500).map(row=><li key={row.id} className="flex min-w-0 flex-col items-start gap-2 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <div className="w-full min-w-0 flex-1 wrap-anywhere"><p className="font-medium">{row.title}</p><p className="text-xs text-muted-foreground">{row.ext.toUpperCase()}{row.state==="uploading"?" · Upload not verified":row.state!=="ready"?" · Deletion needs review":""}</p></div>
        {row.state==="ready" && <div className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto">
          <a target="_blank" rel="noopener noreferrer" className={button+" inline-flex items-center justify-center"} href={endpoint+"?preview="+row.id}>Preview</a>
          <button type="button" className={button+" text-destructive"} disabled={busy} onClick={()=>{setConfirmation("");setTarget(row);}}>Delete permanently</button>
        </div>}
      </li>)}
    </ul>
    <dialog ref={dialog} className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] min-w-0 max-w-md overflow-y-auto rounded-lg border bg-card p-4 text-card-foreground backdrop:bg-black/60 sm:p-5" onCancel={e=>{
      if(busy)e.preventDefault();
      else{setTarget(null);setConfirmation("");}
    }} aria-labelledby="delete-original-title">
      <form className="space-y-3" onSubmit={e=>{e.preventDefault();if(target && confirmation==="DELETE" && !busy)void send(JSON.stringify({id:target.id,confirmation}));}}>
        <h2 id="delete-original-title" className="font-semibold wrap-anywhere">Permanently delete {target?.title}?</h2>
        <p className="text-sm">This removes the original from FloBama storage and cannot be undone. It doesn’t remove copies already downloaded elsewhere.</p>
        <label className="block text-sm">Type DELETE to confirm
          <input value={confirmation} onChange={e=>setConfirmation(e.target.value)} autoComplete="off" className="mt-1 block min-h-11 w-full min-w-0 rounded-md border bg-background px-2 py-2 text-base sm:text-sm" />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={busy} onClick={()=>setTarget(null)}>Cancel</button>
          <button type="submit" className={button+" text-destructive"} disabled={busy || confirmation!=="DELETE"}>{busy?"Checking deletion…":"Delete permanently"}</button>
        </div>
      </form>
    </dialog>
  </>;
}
