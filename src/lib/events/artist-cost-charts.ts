import type { ArtistCostFact, artistCostTotals } from "./calendar-history";

export type ChartAmount = { cents: number; count: number };
export type MonthlyArtistCost = {
  month: string;
  listed: ChartAmount | null;
  paid: ChartAmount | null;
};
export type DatedArtistCost = ArtistCostFact & { day: string };

// These are Central-time show dates, not payment dates.
export function artistCostsByMonth(rows: readonly DatedArtistCost[]) {
  const months = new Map<string, MonthlyArtistCost>();
  const add = (total: ChartAmount | null, cents: number) => ({
    cents: (total?.cents ?? 0) + cents, count: (total?.count ?? 0) + 1,
  });
  for (const row of rows) {
    if (row.paidCents === null && row.calendarFeeCents === null) continue;
    const month = row.day.slice(0, 7);
    const bucket = months.get(month) ?? { month, listed: null, paid: null };
    if (row.calendarFeeCents !== null) bucket.listed = add(bucket.listed, row.calendarFeeCents);
    if (row.paidCents !== null) bucket.paid = add(bucket.paid, row.paidCents);
    months.set(month, bucket);
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}

export function artistCostRanking(totals: ReturnType<typeof artistCostTotals>) {
  const metric: "paid" | "listed" = totals.some(row => row.confirmedCount > 0) ? "paid" : "listed";
  const entries = totals.flatMap(row => {
    const count = metric === "paid" ? row.confirmedCount : row.feeCount;
    const cents = metric === "paid" ? row.confirmedPaid : row.calendarFees;
    return count > 0 ? [{ artist: row.artist, cents, count }] : [];
  }).sort((a, b) => b.cents - a.cents || a.artist.localeCompare(b.artist)).slice(0, 6);
  return { metric, entries };
}
