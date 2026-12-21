import { describe, expect, it } from "vitest";
import { STAFF_MENUS, STAFF_MENU_IDS, menuForPath } from "@/lib/auth/menus";
import { staffNavigationForPath, staffSidebarLabel, staffSidebarSections } from "@/lib/navigation/staff-sidebar";

describe("staff sidebar presentation", () => {
  it("keeps every registered destination exactly once, with no URL changes", () => {
    const items = staffSidebarSections(STAFF_MENU_IDS).flatMap(({ items }) => items).filter((item) => item.id !== "trivia");
    expect(items.map(({ id, href }) => [id, href]).sort())
      .toEqual(STAFF_MENUS.map(({ id, href }) => [id, href]).sort());
    expect(items.slice(0, 4).map(({ id }) => id))
      .toEqual(["dashboard", "screens", "cameras", "server"]);
    expect(items.at(-1)?.id).toBe("production");
  });

  it("shows no empty group and no unauthorized menu on a limited account", () => {
    expect(staffSidebarSections(["screens", "settings"]).map(({ title, items }) => [
      title, items.map(({ id }) => id),
    ])).toEqual([["Live operations", ["screens"]], ["Venue tools", ["settings"]], ["Beta", ["trivia"]]]);
    expect(staffSidebarSections([])).toEqual([]);
  });

  it("lists Artist Costs separately only when the staff shell authorizes it", () => {
    const links = (enabled: readonly ("programming" | "artists")[], show: boolean) => staffSidebarSections(enabled, show)
      .flatMap(({ items }) => items.map(({ id, href }) => [id, href]));
    expect(links(["programming", "artists"], true)).toEqual([
      ["programming", "/programming"], ["artistCosts", "/programming/history"], ["artists", "/artists"],
    ]);
    expect(links(["programming"], false)).toEqual([["programming", "/programming"]]);
    expect(links(["artists"], true)).toEqual([["artists", "/artists"]]);
    expect(staffNavigationForPath("/programming/history?range=all", true)).toBe("artistCosts");
    expect(staffNavigationForPath("/programming/history", false)).toBe("programming");
    expect(staffNavigationForPath("/programming/history-alt", true)).toBe("programming");
    expect(staffNavigationForPath("/programming", true)).toBe("programming");
  });

  it("uses the same plain-language labels for nested routes", () => {
    expect(staffSidebarLabel(menuForPath("/screens/setup")!)).toBe("LED Wall");
    expect(staffSidebarLabel(menuForPath("/events/tonight")!)).toBe("Show Schedule");
    expect(menuForPath("/admin/ticketing/sales")).toBe("ticketing");
  });
});
