import { expect, it } from "vitest";
import { artistCostRanking, artistCostsByMonth } from "@/lib/events/artist-cost-charts";
import { artistCostTotals } from "@/lib/events/calendar-history";

it("groups show dates newest first and keeps listed fees and verified zero distinct", () => {
  expect(artistCostsByMonth([
    { artist: "A", day: "2026-06-30", calendarFeeCents: 35000, paidCents: null },
    { artist: "B", day: "2026-06-06", calendarFeeCents: null, paidCents: 0 },
    { artist: "C", day: "2026-06-07", calendarFeeCents: 30001, paidCents: 29003 },
    { artist: "D", day: "2026-10-01", calendarFeeCents: null, paidCents: null },
    { artist: "E", day: "2026-09-01", calendarFeeCents: 0, paidCents: null },
  ])).toEqual([
    { month: "2026-09", listed: { cents: 0, count: 1 }, paid: null },
    { month: "2026-06", listed: { cents: 65001, count: 2 }, paid: { cents: 29003, count: 2 } },
  ]);
});

it("ranks confirmed payments instead of mixing in larger unverified fees", () => {
  const quotes = [{ artist: "Quoted", calendarFeeCents: 100000, paidCents: null }];
  expect(artistCostRanking(artistCostTotals(quotes))).toEqual({
    metric: "listed", entries: [{ artist: "Quoted", cents: 100000, count: 1 }],
  });
  expect(artistCostRanking(artistCostTotals([...quotes,
    { artist: "Paid", calendarFeeCents: 75000, paidCents: 50000 },
    { artist: "Settled at zero", calendarFeeCents: null, paidCents: 0 },
  ]))).toEqual({ metric: "paid", entries: [
    { artist: "Paid", cents: 50000, count: 1 }, { artist: "Settled at zero", cents: 0, count: 1 },
  ] });
  expect(artistCostRanking([]).entries).toEqual([]);
});
