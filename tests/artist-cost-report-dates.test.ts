import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import CalendarHistory from "../src/app/(staff)/programming/history/page";

const mock = vi.hoisted(() => ({ linkError: false }));
vi.mock("@/lib/auth/staff", () => ({ getStaffContext: async () => ({
  status: "ok", role: "admin", menus: ["programming"], email: "admin@example.com", userId: "admin",
  venue: { id: "venue" },
}) }));
vi.mock("@/actions/calendar-history", () => ({ confirmHistoryPayment: async () => undefined }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceRoleClient: () => ({
  from(table: string) {
    let from = "", to = "", selection = "";
    const query = {
      select: (fields: string) => { selection = fields; return query; },
      eq: () => query, not: () => query, order: () => query,
      gte: (_: string, date: string) => { from = date; return query; },
      lte: (_: string, date: string) => { to = date; return query; },
      range: async () => {
        if (table === "event_band_costs") return { error: null, data: [
          { event_id: "linked", paid_cents: 12000, events: { title: "Internal Show", starts_at: "2027-01-01T08:00:00Z" } },
          { event_id: "unlinked", paid_cents: 3000, events: { title: "Unlinked Artist", starts_at: "2027-01-01T23:00:00Z" } },
        ] };
        if (selection === "linked_event_id") {
          expect([from, to]).toEqual(["", ""]);
          return mock.linkError ? { error: true, data: null } : { error: null, data: [{ linked_event_id: "linked" }] };
        }
        expect(selection).toBe("*");
        const day = "2026-12-31";
        const inRange = (!from || from <= day) && (!to || day <= to);
        return { error: null, data: inRange ? [
          { id: "archive", linked_event_id: "linked", artist_name: "Archived Artist", title: "Archived Show",
            local_day: day, calendar_fee_cents: 15000, paid_cents: null },
        ] : [] };
      },
    };
    return query;
  },
}) }));

async function report(from: string, to: string) {
  Reflect.set(globalThis, "React", React);
  try { return renderToStaticMarkup(await CalendarHistory({ searchParams: Promise.resolve({ range: "custom", from, to }) })); }
  finally { Reflect.deleteProperty(globalThis, "React"); }
}

it("attributes linked payments once to the archive's Central show date", async () => {
  const jan = await report("2027-01-01", "2027-01-03");
  expect(jan).toContain("$30.00");
  expect(jan).toContain("Unlinked Artist");
  for (const absent of ["$120.00", "$150.00", "Internal Show", "Archived Artist"]) expect(jan).not.toContain(absent);

  const dec = await report("2026-12-31", "2026-12-31");
  expect(dec).toContain("$120.00");
  expect(dec).toContain("Archived Artist");
  expect(dec).not.toContain("Unlinked Artist");

  const both = await report("2026-12-31", "2027-01-03");
  expect(both).toMatch(/Confirmed paid<\/p><p[^>]*>\$150\.00<\/p>/); // $120 linked + $30 unlinked.
  expect(both).not.toContain("$270.00");
  expect(both).not.toContain("Internal Show");
});

it("does not produce a partial total when it cannot check archived links", async () => {
  mock.linkError = true;
  try {
    const jan = await report("2027-01-01", "2027-01-03");
    expect(jan).toContain("load linked show history");
    expect(jan).not.toContain("$120.00");
  } finally { mock.linkError = false; }
});
