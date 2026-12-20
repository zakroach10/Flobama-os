import { DateTime } from "luxon";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { EVENT_STATUS_LABELS } from "@/lib/constants";
import { formatVenueDateTime, formatVenueTime } from "@/lib/timezone";

type Lookup = { title: string | null; fromDate: string | null; toDate: string | null };
type EventLookupResult = { ok: boolean; reply: string; href?: string; hrefLabel?: string };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RESULTS = 6;

export function floEventWindow({fromDate,toDate}: Lookup, timeZone: string) {
  if (!fromDate && !toDate) return null;
  const first = fromDate ?? toDate!;
  const last = toDate ?? first;
  if (!DAY.test(first) || !DAY.test(last)) return false;
  const start = DateTime.fromISO(first,{zone:timeZone}).startOf("day");
  const end = DateTime.fromISO(last,{zone:timeZone}).plus({days:1}).startOf("day");
  if (!start.isValid || !end.isValid || end <= start || end.diff(start,"days").days > 32) return false;
  return { start:start.toUTC().toISO()!, end:end.toUTC().toISO()! };
}

export async function lookupFloEvents(
  client: SupabaseClient<Database>,
  scope: { venueId: string; menus: readonly string[]; timeZone: string },
  input: Lookup,
  now = new Date(),
): Promise<EventLookupResult> {
  if (!scope.menus.includes("programming")) return {ok:false,reply:"This account doesn’t have access to Show Schedule."};
  const range = floEventWindow(input,scope.timeZone);
  if (range === false) return {ok:false,reply:"Give me a valid date or a range of up to 32 days."};
  const title = input.title?.trim();
  const base = () => client.from("events")
    .select("id,title,starts_at,ends_at,status,visibility,location_label,event_artists(display_order,artists(name))")
    .eq("venue_id",scope.venueId)
    .is("archived_at",null);
  async function list(past = false) {
    let query = base();
    if (title) query=query.ilike("title",`%${title.replace(/[\\%_]/g,"\\$&")}%`);
    if (range) query=query.gte("starts_at",range.start).lt("starts_at",range.end);
    else query=past ? query.lt("ends_at",now.toISOString()) : query.gte("ends_at",now.toISOString());
    return query.order("starts_at",{ascending:!past}).limit(MAX_RESULTS+1);
  }
  let {data,error} = await list();
  if (!error && !data?.length && !range && title) ({data,error}=await list(true));
  if (error) return {ok:false,reply:"I couldn’t look up the schedule. Try again."};
  const events = (data ?? []).slice(0,MAX_RESULTS);
  if (!events.length) return {ok:true,reply:title ? `I didn’t find a show matching “${title}”.` : "I didn’t find any shows for that time.",href:"/programming",hrefLabel:"Open Show Schedule"};
  const lines=events.map(event=>{
    const artists=[...(event.event_artists ?? [])].sort((a,b)=>a.display_order-b.display_order)
      .map(row=>row.artists?.name).filter(Boolean).join(", ");
    const when=formatVenueDateTime(event.starts_at,scope.timeZone,"ccc, LLL d, yyyy 'at' h:mm a");
    const dates=[when,formatVenueTime(event.ends_at,scope.timeZone)].filter(Boolean).join(" to ");
    return [`${event.title}: ${dates}`,artists,event.location_label,EVENT_STATUS_LABELS[event.status],
      event.visibility!=="public" ? "not public" : null].filter(Boolean).join(" · ");
  });
  if ((data?.length ?? 0)>MAX_RESULTS) lines.push("See Show Schedule for more.");
  return {ok:true,reply:lines.join("\n"), href:events.length===1 ? `/programming/${events[0].id}` : "/programming",
    hrefLabel:events.length===1 ? "Open event" : "Open Show Schedule"};
}
