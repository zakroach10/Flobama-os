"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getStaffContext } from "@/lib/auth/staff";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { calendarMoney } from "@/lib/events/calendar-history";

export async function confirmHistoryPayment(form: FormData) {
  const context=await getStaffContext();
  if(!canViewBandCosts(context))redirect("/programming");
  const id=z.string().uuid().safeParse(form.get("id"));
  const input=form.get("amount");
  const cents=typeof input==="string"?calendarMoney(input):null;
  const db=createServiceRoleClient();
  if(!id.success||cents===null||form.get("verified")!=="yes"||!db)redirect("/programming/history?payment=invalid");
  // Only previously unconfirmed archive events. A linked event is edited on
  // its own Overview page so it can never be counted from both sources.
  const {data,error}=await db.from("calendar_show_history").update({
    paid_cents:cents,paid_confirmed_at:new Date().toISOString(),paid_confirmed_by:context.userId,
  }).eq("venue_id",context.venue.id).eq("id",id.data).is("linked_event_id",null).is("paid_confirmed_at",null).select("id").maybeSingle();
  if(error||!data)redirect("/programming/history?payment=invalid");
  revalidatePath("/programming/history");
  redirect("/programming/history?payment=saved");
}
