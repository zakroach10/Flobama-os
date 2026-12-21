import { describe, expect, it } from "vitest";
import { canUseSignMaker, layoutSign, SIGN_LIMIT, SIGN_MAX_SIZE, SIGN_MESSAGE, SIGN_MIN_SIZE, SIGN_PAGE } from "@/lib/sign-maker";
import { staffMobileShortcuts } from "@/lib/navigation/staff-mobile-nav";
import { staffNavigationForPath, staffSidebarSections } from "@/lib/navigation/staff-sidebar";
import type { StaffContext } from "@/lib/auth/staff";

const measure = (line: string, size: number) => Array.from(line).length * size * 0.55;
const staff = {
  status: "ok", userId: "member", role: "viewer", menus: ["dashboard", "settings"], email: undefined,
  venue: { id: "venue" }, profile: null,
} as Extract<StaffContext, { status: "ok" }>;

describe("Sign Maker", () => {
  it("keeps a simple announcement big without a manual size setting", () => {
    const sign = layoutSign("CLOSED", measure);
    expect(sign).toMatchObject({ size: 162, lines: ["CLOSED"], fits: true });
    expect(SIGN_PAGE).toEqual({ width: 612, height: 792 });
    expect(layoutSign("OPEN", measure).size).toBe(SIGN_MAX_SIZE);
    expect(layoutSign(" \n\t ", measure).lines).toEqual([]);
  });
  it("fits long signs inside the one-page margins without dropping words", () => {
    const message = "Please use the other entrance. ".repeat(16).slice(0, SIGN_LIMIT).trim();
    const sign = layoutSign(message, measure);
    expect(sign.fits).toBe(true);
    expect(sign.lines.join(" ")).toBe(message);
    expect(sign.size).toBeLessThan(SIGN_MAX_SIZE);
    expect(sign.lines.every((line) => measure(line, sign.size) <= SIGN_MESSAGE.width)).toBe(true);
    expect(sign.lines.length * sign.lineHeight).toBeLessThanOrEqual(SIGN_MESSAGE.height - 12);
  });
  it("honors manual breaks and never splits a long word inside a grapheme", () => {
    expect(layoutSign("Use side entrance\n\nThank you", measure).lines).toContain("");
    const word = "e\u0301".repeat(100);
    const sign = layoutSign(word, measure);
    expect(sign.fits).toBe(true);
    expect(sign.lines.join("")).toBe(word);
    expect(sign.lines.every((line) => /(?:e\u0301)+$/u.test(line))).toBe(true);
  });
  it("blocks output if too many separate lines cannot fit legibly", () => {
    const sign = layoutSign(Array.from({ length: 40 }, () => "A").join("\n"), measure);
    expect(sign).toMatchObject({ fits: false, size: SIGN_MIN_SIZE });
  });
  it("offers Sign Maker under Venue tools and highlights More on mobile", () => {
    expect(staffNavigationForPath("/venue/sign-maker")).toBe("signMaker");
    expect(staffSidebarSections(staff.menus, false, false, true).find(({ title }) => title === "Venue tools")?.items[0].id).toBe("signMaker");
    expect(staffSidebarSections(staff.menus).some(({ items }) => items.some((item) => item.id === "signMaker"))).toBe(false);
    expect(staffMobileShortcuts(staff.menus, "signMaker", false, false, true).moreSelected).toBe(true);
  });
  it("keeps this staff tool out of dedicated wall, server and audience consoles", () => {
    expect(canUseSignMaker(staff)).toBe(true);
    expect(canUseSignMaker({ ...staff, menus: ["screens"] })).toBe(false);
    expect(canUseSignMaker({ ...staff, menus: ["server"], role: "server" })).toBe(false);
    expect(canUseSignMaker({ ...staff, menus: ["audience"], role: "interactor" })).toBe(false);
    expect(canUseSignMaker({ status: "unauthenticated" })).toBe(false);
  });
});
