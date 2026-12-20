import { afterEach, expect, it, vi } from "vitest";
import { eventDialogHref, newEventDefaults } from "@/lib/events/create-event-dialog";

afterEach(()=>vi.useRealTimers());

it("opens on the current page and closes without losing schedule filters",()=>{
  const params={window:"past",q:"Band & Friends", page:"2",status:["draft","published"]};
  const open=eventDialogHref("/programming",params,true);
  const closed=eventDialogHref("/programming",{...params,addEvent:"1"},false);
  expect(open).toBe(closed+"&addEvent=1");
  expect(closed).toBe("/programming?window=past&q=Band+%26+Friends&page=2&status=draft&status=published");
  expect(eventDialogHref("/dashboard",{},true)).toBe("/dashboard?addEvent=1");
  expect(eventDialogHref("/dashboard",{addEvent:"1"},false)).toBe("/dashboard");
});

it("starts an unpublished draft on the venue’s local day",()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T02:00:00Z"));
  expect(newEventDefaults("America/Chicago")).toMatchObject({
    status:"draft",startDate:"2026-12-19",endDate:"2026-12-19",startTime:"20:00",
    endTime:"23:00",timeZone:"America/Chicago",
  });
});
