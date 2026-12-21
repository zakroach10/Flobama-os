import { describe, expect, it } from "vitest";
import { STAFF_MENU_IDS } from "@/lib/auth/menus";
import { staffBetaFeature } from "@/lib/navigation/staff-beta";
import { staffMobileShortcuts } from "@/lib/navigation/staff-mobile-nav";
import { staffNavigationForPath, staffSidebarSections } from "@/lib/navigation/staff-sidebar";

describe("staff beta tools", () => {
  it("groups the exact six destinations once and preserves existing URLs", () => {
    const sections = staffSidebarSections(STAFF_MENU_IDS, true, true);
    const beta = sections.find(({ title }) => title === "Beta");
    expect(beta?.items.map(({ id, href }) => [id, href])).toEqual([
      ["customer", "/customer"], ["verticalScreens", "/screens?tab=vertical"],
      ["trivia", "/screens?tab=trivia"], ["audience", "/audience"], ["ticketing", "/ticketing"], ["production", "/production"],
    ]);
    const main = sections.filter(({ title }) => title !== "Beta").flatMap(({ items }) => items.map(({ id }) => id));
    expect(beta?.items.some(({ id }) => main.includes(id))).toBe(false);
  });

  it("never promotes beta tools into the mobile dock, even for a restricted menu", () => {
    expect(staffMobileShortcuts(["dashboard", "production", "ticketing", "customer"], "production")).toMatchObject({
      entries: [{ id: "dashboard" }], moreSelected: true,
    });
    expect(staffMobileShortcuts(["dashboard", "audience", "artists"], "audience")).toMatchObject({
      entries: [{ id: "dashboard" }, { id: "artists" }], moreSelected: true,
    });
    expect(staffMobileShortcuts(["screens"], "verticalScreens", false, true)).toMatchObject({
      entries: [{ id: "screens" }], moreSelected: true,
    });
    expect(staffMobileShortcuts(["screens"], "trivia").moreSelected).toBe(true);
  });

  it("warns on the actual requested beta routes, including deep links, but not the stable LED Wall", () => {
    const pick = (path: string, tab: string | null = null) => staffBetaFeature(path, tab, STAFF_MENU_IDS, true)?.label;
    expect(pick("/customer/menu")).toBe("Customer App");
    expect(pick("/ticketing/orders")).toBe("Ticketing");
    expect(pick("/programming/the-show/ticketing")).toBe("Ticketing");
    expect(pick("/admin/ticketing/check-in/show")).toBe("Ticketing");
    expect(pick("/audience")).toBe("Audience");
    expect(pick("/audience/settings")).toBe("Audience");
    expect(pick("/audiences")).toBeUndefined();
    expect(pick("/production")).toBe("Production");
    expect(pick("/screens", "vertical")).toBe("Vertical Screens");
    expect(pick("/screens", "trivia")).toBe("Trivia");
    expect(pick("/screens")).toBeUndefined();
    expect(pick("/screens/media", "vertical")).toBeUndefined();
    expect(pick("/customer-checkout")).toBeUndefined();
    expect(pick("/programming/the-show")).toBeUndefined();
    expect(staffNavigationForPath("/screens?tab=trivia")).toBe("trivia");
  });

  it("keeps vertical, trivia, and regular beta items behind their existing access", () => {
    expect(staffSidebarSections(["programming"])).not.toContainEqual(expect.objectContaining({ title: "Beta" }));
    expect(staffSidebarSections(["screens"], false, false).at(-1)?.items.map(({ id }) => id)).toEqual(["trivia"]);
    expect(staffBetaFeature("/screens", "vertical", ["screens"], false)).toBeNull();
    expect(staffBetaFeature("/screens", "trivia", ["dashboard"], true)).toBeNull();
    expect(staffBetaFeature("/audience", null, ["dashboard"], true)).toBeNull();
    expect(staffBetaFeature("/production", null, ["dashboard"], true)).toBeNull();
  });
});
