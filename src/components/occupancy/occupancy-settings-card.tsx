"use client";

import { useState,useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { disableOccupancy } from "@/actions/occupancy";

export function OccupancySettingsCard({enabled,available}:{enabled:boolean;available:boolean}) {
  const [pending,startTransition]=useTransition();
  const [message,setMessage]=useState("");
  const router=useRouter();
  return <section className="space-y-3 rounded-xl border bg-card p-5">
    <h2 className="text-lg font-semibold">Occupancy scans</h2>
    <p className="text-sm text-muted-foreground">{available?(enabled?"Scans enabled. Production protections still apply.":"All occupancy scans are disabled."):"Apply the occupancy migration to configure scanning."}</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className="rounded-md border px-3 py-2 text-sm disabled:opacity-50" disabled={pending||!available||!enabled} onClick={()=>startTransition(async()=>{try {const r=await disableOccupancy();setMessage(r.message);router.refresh();} catch {setMessage("Could not disable scans. Stop the Mac client locally.");}})}>Disable all scans</button>
      <Link className="rounded-md border px-3 py-2 text-sm font-medium" href="/cameras/occupancy">Open occupancy settings</Link>
    </div>
    {message&&<p role="status" className="text-sm">{message}</p>}
  </section>;
}
