import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FacebookCopyInput } from "@/lib/events/facebook-copy";

const mocks = vi.hoisted(() => ({
  staff: vi.fn(),
  supabase: vi.fn(),
  eventById: vi.fn(),
  panel: vi.fn(),
  expenses: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => createElement("a", props, children),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`redirect:${path}`); },
  notFound: () => { throw new Error("not-found"); },
}));
vi.mock("@/lib/auth/staff", () => ({ getStaffContext: mocks.staff }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: mocks.supabase }));
vi.mock("@/lib/queries/events", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/queries/events")>(),
  getEventById: mocks.eventById,
}));
vi.mock("@/lib/queries/band-costs", () => ({ getBandCost: async () => null }));
vi.mock("@/lib/queries/event-expenses", () => ({ getEventExpenses: mocks.expenses }));
vi.mock("@/actions/event-expenses", () => ({ saveEventExpense: vi.fn() }));
vi.mock("@/components/events/event-actions", () => ({ EventActions: () => null }));
vi.mock("@/components/events/event-band-costs", () => ({ EventBandCosts: () => null }));
vi.mock("@/components/events/facebook-copy-panel", () => ({
  FacebookCopyPanel: (props: { artistIds: string[]; source: FacebookCopyInput }) => {
    mocks.panel(props);
    return createElement("h2", null, "Facebook copy panel");
  },
}));

import EventDetailPage from "@/app/(staff)/programming/[id]/page";
import EventSocialCopyPage from "@/app/(staff)/programming/[id]/social-copy/page";

const event = {
  id: "show",
  venue_id: "venue",
  title: "Friday show",
  status: "published",
  event_type: "live_music",
  public_description: "Live music",
  starts_at: "2026-12-26T01:00:00Z",
  ends_at: "2026-12-26T04:00:00Z",
  location_label: "Main stage",
  visibility: "public",
  ticket_url: "https://example.com/tickets",
  cover_label: "$10",
  is_ticketed: true,
  internal_notes: "Private notes",
  event_artists: [
    { artist_id: "opener", display_order: 2, artists: { name: "Opener" } },
    { artist_id: "headliner", display_order: 1, artists: { name: "Headliner" } },
  ],
};

const params = Promise.resolve({ id: "show" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.staff.mockResolvedValue({
    status: "ok",
    role: "manager",
    venue: { id: "venue", name: "FloBama", timezone: "America/Chicago" },
  });
  mocks.supabase.mockResolvedValue({});
  mocks.expenses.mockResolvedValue(null);
  mocks.eventById.mockResolvedValue({ event, error: null });
});

describe("event Social copy tab", () => {
  it("links from Overview without mounting the Facebook copy panel", async () => {
    const html = renderToStaticMarkup(await EventDetailPage({ params }));
    expect(html).toMatch(/href="\/programming\/show\/social-copy"[^>]*>Social copy<\/a>/);
    expect(html).toMatch(/href="\/programming\/show" aria-current="page"/);
    expect(html).toContain(event.internal_notes);
    expect(html).not.toContain("Other event expenses");
    expect(mocks.panel).not.toHaveBeenCalled();
  });

  it("renders private expense lines and their subtotal on the authorized event overview only", async () => {
    mocks.expenses.mockResolvedValue({
      available: true,
      rows: [
        { id: "rental", title: "Stage rental", amount_cents: 10999, created_at: "", updated_at: "" },
        { id: "sound", title: "Sound gear", amount_cents: 2750, created_at: "", updated_at: "" },
      ],
    });
    const overview = renderToStaticMarkup(await EventDetailPage({ params }));
    expect(overview).toContain("Other event expenses");
    expect(overview).toContain("Stage rental");
    expect(overview).toContain("$137.49");
    expect(overview).toContain("Add expense");
    const social = renderToStaticMarkup(await EventSocialCopyPage({ params }));
    expect(social).not.toContain("Stage rental");
    expect(social).not.toContain("$137.49");
  });

  it("marks Social copy current and passes only public data to the same panel", async () => {
    const html = renderToStaticMarkup(await EventSocialCopyPage({ params }));
    expect(html).toMatch(/href="\/programming\/show\/social-copy" aria-current="page"/);
    expect(html).toContain("Facebook copy panel");
    expect(html).not.toContain(event.internal_notes);
    expect(mocks.panel).toHaveBeenCalledWith({
      artistIds: ["headliner", "opener"],
      source: {
        title: event.title,
        publicDescription: event.public_description,
        startsAt: event.starts_at,
        endsAt: event.ends_at,
        timeZone: "America/Chicago",
        locationLabel: event.location_label,
        venueName: "FloBama",
        hosts: ["Headliner", "Opener"],
        ticketUrl: event.ticket_url,
        coverLabel: event.cover_label,
        isTicketed: true,
        eventType: "live_music",
      },
    });
  });

  it("redirects signed-out users before looking up the event", async () => {
    mocks.staff.mockResolvedValue({ status: "signed-out" });
    await expect(EventSocialCopyPage({ params })).rejects.toThrow("redirect:/login");
    expect(mocks.eventById).not.toHaveBeenCalled();
  });

  it("returns not found for an event belonging to another venue", async () => {
    mocks.eventById.mockResolvedValue({ event: { ...event, venue_id: "other" }, error: null });
    await expect(EventSocialCopyPage({ params })).rejects.toThrow("not-found");
    expect(mocks.panel).not.toHaveBeenCalled();
  });
});
