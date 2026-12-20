"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { beginRoomTakeoverAction, endRoomTakeoverAction } from "@/actions/room-view-takeover";

export function RoomTakeoverControl({sessionId,supported,localControlsOn,onApproval,compact=false}:{
  sessionId:string;
  supported:boolean;
  localControlsOn:boolean;
  compact?:boolean;
  onApproval:(sessionId:string|null)=>void;
}) {
  const [confirm,setConfirm]=useState(false);
  const [pending,setPending]=useState(false);
  const [expiresAt,setExpiry]=useState(0);
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    if (!expiresAt) return;
    const timeout=window.setTimeout(()=>{
      onApproval(null);
      setExpiry(0);
      setNotice("Camera takeover expired.");
    },Math.max(0,expiresAt-Date.now()));
    return ()=>window.clearTimeout(timeout);
  },[expiresAt,onApproval]);

  const approve=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    const form=event.currentTarget;
    const password=new FormData(form).get("password");
    form.reset();
    if (pending || typeof password!=="string" || !password || document.hidden) return;
    setPending(true);
    setNotice("");
    try {
      const result=await beginRoomTakeoverAction({sessionId,password});
      if (!result.ok) {setNotice(result.message);return;}
      if (document.hidden) {void endRoomTakeoverAction(sessionId).catch(()=>{});return;}
      setExpiry(Date.parse(result.expiresAt));
      onApproval(sessionId);
      setConfirm(false);
    } catch {setNotice("Could not confirm camera takeover.");}
    finally {setPending(false);}
  };

  const release=async()=>{
    if (pending) return;
    setPending(true);
    onApproval(null);
    try {
      const result=await endRoomTakeoverAction(sessionId);
      if (!result.ok) {
        const message = "Could not confirm release. Stop Live View to end the takeover.";
        setNotice(message);
        if(compact)toast.error(message);
        return;
      }
      setExpiry(0);
      setNotice("Takeover ended.");
    } catch {
      const message = "Could not confirm release. Stop Live View to end the takeover.";
      setNotice(message);
      if(compact)toast.error(message);
    }
    finally {setPending(false);}
  };

  if (localControlsOn && !expiresAt && !confirm) return null;
  const passwordForm = (
        <form onSubmit={approve} className="space-y-2">
          <label htmlFor="room-takeover-password" className="block text-sm">Your FloBama account password</label>
          <input id="room-takeover-password" name="password" type="password" autoComplete="current-password" required
            maxLength={1024} disabled={pending} className="h-9 w-full max-w-72 rounded border bg-background px-3" />
          <p className="text-sm text-muted-foreground">Control this camera for up to five minutes. This can move the camera during a show. The booth switch stays unchanged.</p>
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>{pending?"Verifying…":"Confirm takeover"}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={()=>{setConfirm(false);setNotice("");}}>Cancel</Button>
          </div>
        </form>
  );
  if(compact) {
    if(!supported) return <span className="text-xs text-muted-foreground">Booth update needed</span>;
    if(expiresAt) return <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={pending}
      onClick={()=>void release()}>End takeover</Button>;
    return <Dialog open={confirm} onOpenChange={open=>{if(!pending){setConfirm(open);if(!open)setNotice("");}}}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" className="min-h-10" />}>Take control</DialogTrigger>
      <DialogContent className="max-h-[80dvh] overflow-y-auto" showCloseButton={!pending}>
        <DialogTitle>Take camera control</DialogTitle>
        {passwordForm}
        {notice && <p role="status" className="text-sm">{notice}</p>}
      </DialogContent>
    </Dialog>;
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      {!supported ? <p className="text-sm">Camera takeover needs an update on the booth Mac.</p>
        : expiresAt ? <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Camera takeover active until {new Date(expiresAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit",second:"2-digit"})}.</span>
          <Button type="button" variant="outline" disabled={pending} onClick={()=>void release()}>End takeover</Button>
        </div> : confirm ?
        passwordForm : <Button type="button" variant="outline" onClick={()=>setConfirm(true)}>Take Camera Control</Button>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </div>
  );
}
