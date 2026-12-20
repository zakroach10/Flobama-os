"use client";

import Link from "next/link";
import { BellIcon, CalendarClockIcon, MonitorIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { mergeStaffNotificationReadKeys, unreadStaffNotifications, type StaffNotification } from "@/lib/navigation/staff-notifications";

export function StaffNotificationBell({scope, pauseBackground=false, placement="header"}:{scope:string;pauseBackground?:boolean;placement?:"header"|"dock"}) {
  const inDock=placement==="dock";
  const key=`flo-staff-notice-read.v1:${scope}`;
  const [read,setRead]=useState<string[]>([]);
  const [items,setItems]=useState<StaffNotification[]>([]);
  const [open,setOpen]=useState(false);
  const [checked,setChecked]=useState(false);
  const [issue,setIssue]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    try {
      const stored:unknown=JSON.parse(localStorage.getItem(key)??"[]");
      setRead(Array.isArray(stored)?stored.filter((x):x is string=>typeof x==="string").slice(-80):[]);
    }catch{ setRead([]); }
  },[key]);

  const refresh=useCallback(async()=>{
    if (document.hidden || active.current) return;
    const controller=new AbortController();
    active.current=controller;
    try {
      const res=await fetch("/api/staff/notifications",{cache:"no-store",signal:controller.signal});
      const data=await res.json();
      if (controller.signal.aborted)return;
      if(!res.ok || !Array.isArray(data.items)){
        if(res.status===401)setItems([]);
        setIssue("Couldn’t check notifications. Try again.");
      }else{
        setItems(data.items);
        setIssue(data.partial?"Some alerts couldn’t be checked.":"");
      }
      setChecked(true);
    }catch{
      if(!controller.signal.aborted){setIssue("Couldn’t check notifications. Try again.");setChecked(true);}
    } finally { if(active.current===controller)active.current=null; }
  },[]);
  useEffect(()=>{
    if(pauseBackground)return;
    const initial=window.setTimeout(()=>void refresh(),600);
    const interval=window.setInterval(()=>void refresh(),90_000);
    const onVisible=()=>{if(!document.hidden)void refresh();};
    document.addEventListener("visibilitychange",onVisible);
    return ()=>{
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange",onVisible);
      active.current?.abort();
      active.current=null;
    };
  },[refresh,pauseBackground]);
  useEffect(()=>()=>active.current?.abort(),[]);

  function markRead(seen: readonly StaffNotification[]) {
    const next=mergeStaffNotificationReadKeys(read,seen);
    setRead(next);
    try{localStorage.setItem(key,JSON.stringify(next));}catch{/* session-only read state */}
  }
  const count=unreadStaffNotifications(items,read);
  return <Sheet open={open} onOpenChange={value=>{setOpen(value);if(value)void refresh();}}>
    <SheetTrigger aria-label={count ? `Notifications, ${count} unread` : "Notifications"}
      render={<button type="button" className={inDock
        ? "flo-staff-bell-button relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1 text-[10px] font-semibold leading-tight text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring sm:text-xs"
        : "flo-staff-bell-button relative inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"} />}>
      <BellIcon aria-hidden="true" className="size-5"/>
      {inDock && <span>Alerts</span>}
      {count>0 && <span aria-hidden="true" className="flo-staff-unread-badge absolute top-1 right-0.5 min-w-4 rounded-full bg-primary px-0.5 text-center text-[10px] font-semibold text-primary-foreground">{count}</span>}
    </SheetTrigger>
    <SheetContent side="bottom" className="flo-staff-menu-sheet mx-auto max-h-[min(82dvh,41rem)] max-w-2xl gap-0 overflow-hidden rounded-t-2xl p-0 [&_[data-slot=sheet-close]]:size-11">
      <SheetHeader className="shrink-0 border-b px-4 py-4 pr-16">
        <SheetTitle>Notifications</SheetTitle>
        <SheetDescription>LED Wall connection and upcoming shows that need attention.</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pt-2 pb-4">
        {!checked && <p role="status" className="px-2 py-4 text-sm text-muted-foreground">Checking notifications…</p>}
        {issue && <p role="status" className="px-2 py-2 text-sm text-muted-foreground">{issue} <button type="button" onClick={()=>void refresh()} className="min-h-11 px-2 font-medium text-primary underline">Retry</button></p>}
        {checked && !issue && items.length===0 && <p className="px-2 py-4 text-sm text-muted-foreground">You’re all caught up.</p>}
        {items.length>0 && <ul className="divide-y">
          {items.map(item=>{
            const Icon=item.kind==="wall"?MonitorIcon:CalendarClockIcon;
            const unread=!read.includes(item.key);
            return <li key={item.key}><Link onClick={()=>{markRead([item]);setOpen(false);}} href={item.href}
              className="flex min-h-12 items-start gap-3 rounded-md px-2 py-3 hover:bg-muted active:bg-muted" >
              <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1"><span className="block break-words font-medium">{item.title}</span><span className="mt-0.5 block break-words text-xs text-muted-foreground">{item.summary}</span></span>
              {unread && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
            </Link></li>;
          })}
        </ul>}
        {count>0 && <button type="button" onClick={()=>markRead(items)} className="mt-2 min-h-11 rounded-md border px-3 text-sm font-medium hover:bg-muted">Mark all as read</button>}
      </div>
    </SheetContent>
  </Sheet>;
}
