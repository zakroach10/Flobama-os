import { expect, it, vi } from "vitest";
import { floEventWindow, lookupFloEvents } from "@/lib/assistant/event-lookup";

it("uses local day boundaries, including daylight-saving changes",()=>{
  expect(floEventWindow({title:null,fromDate:"2027-03-14",toDate:null},"America/Chicago"))
    .toEqual({start:"2027-03-14T06:00:00.000Z",end:"2027-03-15T05:00:00.000Z"});
  expect(floEventWindow({title:null,fromDate:"2027-03-01",toDate:"2027-05-01"},"America/Chicago")).toBe(false);
  expect(floEventWindow({title:null,fromDate:"March",toDate:null},"America/Chicago")).toBe(false);
});

it("does not query schedule data if the menu is not granted",async()=>{
  const from=vi.fn();
  const reply=await lookupFloEvents({from} as never,{venueId:"flo",menus:[],timeZone:"America/Chicago"},{title:null,fromDate:null,toDate:null});
  expect(reply.ok).toBe(false);
  expect(from).not.toHaveBeenCalled();
});

it("looks up matching records with a venue boundary and a bounded request",async()=>{
  const b={select:vi.fn(),eq:vi.fn(),is:vi.fn(),ilike:vi.fn(),gte:vi.fn(),lt:vi.fn(),order:vi.fn(),limit:vi.fn()};
  for(const name of ["select","eq","is","ilike","gte","lt","order"] as const)b[name].mockReturnValue(b);
  b.limit.mockResolvedValue({data:[{id:"event-1",title:"Show one",starts_at:"2026-12-20T01:00:00Z",ends_at:"2026-12-20T04:00:00Z",status:"draft",visibility:"private",event_artists:[{display_order:1,artists:{name:"Artist one"}}]}],error:null});
  const from=vi.fn(()=>b);
  const result=await lookupFloEvents({from} as never,{venueId:"flo",menus:["programming"],timeZone:"America/Chicago"},{title:"Show%",fromDate:"2026-12-19",toDate:null});
  expect(b.eq).toHaveBeenCalledWith("venue_id","flo");
  expect(b.ilike).toHaveBeenCalledWith("title","%Show\\%%");
  expect(b.limit).toHaveBeenCalledWith(7);
  expect(b.select.mock.calls[0][0]).not.toContain("internal_notes");
  expect(result.reply).toContain("Artist one");
  expect(result.reply).toContain("not public");
  expect(result.href).toBe("/programming/event-1");
});
