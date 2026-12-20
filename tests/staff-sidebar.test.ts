import { describe, expect, it } from "vitest";
import { STAFF_MENUS, STAFF_MENU_IDS, menuForPath } from "@/lib/auth/menus";
import { staffSidebarLabel, staffSidebarSections } from "@/lib/navigation/staff-sidebar";

describe("staff sidebar presentation", () => {
  it("keeps every registered destination exactly once, with no URL changes", () => {
    const items = staffSidebarSections(STAFF_MENU_IDS).flatMap(({ items }) => items);
    expect(items.map(({ id, href }) => [id, href]).sort())
      .toEqual(STAFF_MENUS.map(({ id, href }) => [id, href]).sort());
    expect(items.slice(0, 4).map(({ id }) => id))
      .toEqual(["dashboard", "screens", "cameras", "production"]);
    expect(items.at(-1)?.id).toBe("settings");
  });

  it("shows no empty group and no unauthorized menu on a limited account", () => {
    expect(staffSidebarSections(["screens", "settings"]).map(({ title, items }) => [
      title, items.map(({ id }) => id),
    ])).toEqual([["Live operations", ["screens"]], ["Venue tools", ["settings"]]]);
    expect(staffSidebarSections([])).toEqual([]);
  });

  it("uses the same plain-language labels for nested routes", () => {
    expect(staffSidebarLabel(menuForPath("/screens/setup")!)).toBe("LED Wall");
    expect(staffSidebarLabel(menuForPath("/events/tonight")!)).toBe("Show Schedule");
    expect(menuForPath("/admin/ticketing/sales")).toBe("ticketing");
  });
});
