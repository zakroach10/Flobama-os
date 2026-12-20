import { DateTime } from "luxon";
import type { EventFormInput } from "@/lib/validation/schemas";

export type EventDialogParams = Record<string, string | string[] | undefined>;
export const ADD_EVENT_QUERY = "addEvent";

export function eventDialogHref(path: "/dashboard" | "/programming", params: EventDialogParams, open: boolean) {
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries(params)) {
    if (key === ADD_EVENT_QUERY || value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) query.append(key,entry);
  }
  if (open) query.set(ADD_EVENT_QUERY,"1");
  return query.size ? `${path}?${query}` : path;
}

export function newEventDefaults(timeZone: string): EventFormInput {
  const day = DateTime.now().setZone(timeZone).toFormat("yyyy-LL-dd");
  return {
    title:"", eventType:"live_music", startDate:day, startTime:"20:00",
    endDate:day, endTime:"23:00", locationLabel:"", publicDescription:"",
    internalNotes:"", status:"draft", visibility:"public", featured:false,
    isTicketed:false, ticketUrl:"", coverLabel:"", artistIds:[], timeZone,
  };
}
