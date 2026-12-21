import { expect,it } from "vitest";
import { staffMobileShortcuts } from "@/lib/navigation/staff-mobile-nav";

it("keeps daily tools stable and marks More for a valid secondary destination",()=>{
  const menus=["dashboard","screens","cameras","programming","booking","settings","spoton"] as const;
  const a=staffMobileShortcuts(menus,"booking");
  const b=staffMobileShortcuts(menus,"screens");
  expect(a.entries.map(x=>x.shortLabel)).toEqual(["Home","LED Wall","Room Cam","Schedule"]);
  expect(b.entries).toEqual(a.entries);
  expect(a.moreSelected).toBe(true);
  expect(b.moreSelected).toBe(false);
});
it("only shows authorized pages and keeps external tools under More",()=>{
  expect(staffMobileShortcuts(["dashboard","programming"],"screens")).toMatchObject({
    entries:[{id:"dashboard"},{id:"programming"}],moreSelected:false,
  });
  expect(staffMobileShortcuts(["spoton"],"spoton")).toEqual({entries:[],moreSelected:true});
  expect(staffMobileShortcuts(["server"],"server").entries.map(x=>x.href)).toEqual(["/server"]);
});

it("highlights More for Artist Costs without displacing or selecting Schedule", () => {
  const menus = ["dashboard", "programming"] as const;
  expect(staffMobileShortcuts(menus, "artistCosts", true)).toMatchObject({
    entries: [{ id: "dashboard" }, { id: "programming" }],
    moreSelected: true,
  });
  expect(staffMobileShortcuts(menus, "artistCosts", false).moreSelected).toBe(false);
});
