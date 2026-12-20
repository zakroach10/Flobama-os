import { expect,it } from "vitest";
import { artistCostTotals,calendarMoney } from "@/lib/events/calendar-history";

it("groups the same artist while keeping calendar fees separate from confirmed payments",()=>{
  const [t]=artistCostTotals([
    {artist:"The Slaw Dogs",calendarFeeCents:35000,paidCents:null},
    {artist:"the slaw DOGS",calendarFeeCents:35000,paidCents:32000},
  ]);
  expect(t).toMatchObject({shows:2,calendarFees:70000,confirmedPaid:32000,confirmedCount:1});
});
it("parses verified payment dollars into integer cents without floating point rounding",()=>{
  expect(calendarMoney("$1,825.93")).toBe(182593);
  expect(calendarMoney("0")).toBe(0);
  expect(calendarMoney("-250")).toBeNull();
  expect(calendarMoney("400 vs 450")).toBeNull();
});
