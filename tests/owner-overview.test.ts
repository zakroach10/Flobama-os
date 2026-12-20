import { expect, it } from "vitest";
import { ownerProgrammingAttention, ownerShowSummary } from "@/lib/dashboard/owner-overview";
import { staffSignInDestination } from "@/lib/auth/redirects";
import { defaultMenusForRole } from "@/lib/auth/menus";
import type { EventRow } from "@/lib/queries/events";

const event = (id: string, hour: number, status: EventRow["status"] = "published") => ({
  id, title: id, status, starts_at: `2026-12-20T0${hour}:00:00Z`, ends_at: `2026-12-20T0${hour + 1}:00:00Z`,
}) as EventRow;

it("separates the show scheduled now from the next published show", () => {
  const live = event("Current", 3);
  const next = event("Next", 6);
  const result = ownerShowSummary([event("Past", 2), live, event("Draft", 4, "draft"), event("Canceled", 5, "cancelled")],
    [next, live], new Date("2026-12-20T03:10:00Z"));
  expect(result).toEqual({ inProgress: live, next });
});

it("groups attention by event with the earliest show first", () => {
  const early = event("Early", 3);
  const later = event("Later", 5, "draft");
  const rows = ownerProgrammingAttention({
    draftEvents: [later], liveMusicMissingArtists: [early],
    artistsMissingLogos: [{ artistId: "artist", artistName: "Artist", eventId: later.id, eventTitle: later.title, startsAt: later.starts_at, bucket: "this_week" }],
  });
  expect(rows.map(({ id, issues }) => ({ id, issues }))).toEqual([
    { id: "Early", issues: ["No artist assigned"] },
    { id: "Later", issues: ["Unpublished draft", "Logo needed: Artist"] },
  ]);
});

it("opens owner and dedicated workspaces using existing grants only", () => {
  expect(staffSignInDestination(defaultMenusForRole("admin"))).toBe("/dashboard");
  expect(staffSignInDestination(defaultMenusForRole("manager"))).toBe("/dashboard");
  expect(staffSignInDestination(defaultMenusForRole("server"))).toBe("/server");
  expect(staffSignInDestination(defaultMenusForRole("interactor"))).toBe("/audience");
  expect(staffSignInDestination(["screens"])).toBe("/screens");
  expect(staffSignInDestination(["production"])).toBe("/production");
  expect(staffSignInDestination(["dashboard", "production"], "/production")).toBe("/production");
  expect(staffSignInDestination(["server"], "/production")).toBe("/server");
  expect(staffSignInDestination(["server"], "//other.invalid")).toBe("/server");
  expect(staffSignInDestination([], "/desktop")).toBe("/desktop");
  expect(staffSignInDestination([])).toBe("/no-menus");
});
