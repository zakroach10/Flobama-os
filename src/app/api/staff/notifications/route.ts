import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth/staff";
import { isAudienceOnlyShell, isWallOpsShell } from "@/lib/auth/menus";
import { canManageProgramming } from "@/lib/auth/permissions";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isDisplayDeviceStale } from "@/lib/display-devices/types";
import { isAgentStale } from "@/lib/screens/led-wall";
import { formatVenueDateTime } from "@/lib/timezone";
import { notificationHref, type StaffNotification } from "@/lib/navigation/staff-notifications";
export const dynamic="force-dynamic";

const respond = (data:object,status=200) => NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});
export async function GET() {
  const staff=await getStaffContext();
  if (staff.status!=="ok")return respond({error:"Sign in to see alerts."},401);
  if (isWallOpsShell(staff.menus) || isAudienceOnlyShell(staff.menus))return respond({items:[],partial:false});
  const db=await createServerSupabaseClient();
  if (!db)return respond({error:"Alerts unavailable."},503);

  const canSeeWall=staff.menus.includes("screens");
  const canSeeDrafts=staff.menus.includes("programming") && canManageProgramming(staff.role);
  const now=new Date();
  const until=new Date(now.getTime()+7*86400_000);
  const venue=staff.venue.id;
  const settled = await Promise.allSettled([
    canSeeWall ? Promise.all([
      db.from("display_devices").select("last_seen_at,id")
        .eq("venue_id",venue).eq("kind","led_runner").is("revoked_at",null)
        .order("last_seen_at",{ascending:false,nullsFirst:false}).limit(1).maybeSingle(),
      db.from("led_wall_agent_status").select("last_seen_at").eq("venue_id",venue).maybeSingle(),
    ]) : Promise.resolve(null),
    canSeeDrafts ? db.from("events").select("id,title,starts_at,updated_at")
      .eq("venue_id",venue).is("archived_at",null).eq("status","draft")
      .gte("starts_at",now.toISOString()).lte("starts_at",until.toISOString())
      .order("starts_at",{ascending:true}).limit(6) : Promise.resolve(null),
  ]);
  const items:StaffNotification[]=[];
  let partial=settled.some(result=>result.status==="rejected");
  const wall=settled[0].status==="fulfilled" ? settled[0].value : null;
  if (wall) {
    const [runner,booth]=wall;
    if (runner.error || booth.error) partial=true;
    else if ((runner.data || booth.data?.last_seen_at) &&
      isDisplayDeviceStale(runner.data?.last_seen_at??null) &&
      (!booth.data?.last_seen_at || isAgentStale(booth.data.last_seen_at))) {
      items.push({key:`wall:${runner.data?.last_seen_at ?? booth.data?.last_seen_at ?? "not-checked"}`,kind:"wall",
        title:"LED Wall connection not confirmed",summary:"Check with the booth before sending another change. The wall may still be playing locally.",
        href:notificationHref("wall")});
    }
  }
  const drafts=settled[1].status==="fulfilled" ? settled[1].value : null;
  if (drafts?.error) partial=true;
  for (const row of drafts?.data??[]) {
    items.push({key:`draft:${row.id}:${row.updated_at??row.starts_at}`,kind:"schedule",
      title:row.title,summary:`Unpublished show · ${formatVenueDateTime(row.starts_at,staff.venue.timezone)}`,
      href:notificationHref("schedule",row.id)});
  }
  return respond({items,partial});
}
