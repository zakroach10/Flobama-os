import type { artistCostRanking, ChartAmount, MonthlyArtistCost } from "@/lib/events/artist-cost-charts";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const monthLabel = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", timeZone: "UTC" });

function AmountBar({ amount, maximum, metric }: {
  amount: ChartAmount | null;
  maximum: number;
  metric: "paid" | "listed";
}) {
  return <div className="min-w-0 space-y-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
      <span className="text-muted-foreground">{metric === "paid" ? "Confirmed paid" : "Calendar-listed"}</span>
      <span className="font-semibold tabular-nums">{amount ? dollars.format(amount.cents / 100) : metric === "paid" ? "Not verified" : "Not listed"}</span>
    </div>
    {amount && <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={metric === "paid" ? "h-full rounded-full bg-primary" : "h-full rounded-full bg-sky-700 dark:bg-sky-400"}
        style={{ width: `${(amount.cents / maximum) * 100}%` }} />
    </div>}
  </div>;
}

export function ArtistCostCharts({ months, ranking }: {
  months: MonthlyArtistCost[];
  ranking: ReturnType<typeof artistCostRanking>;
}) {
  const monthMax = months.reduce((max, row) => Math.max(max, row.listed?.cents ?? 0, row.paid?.cents ?? 0), 1);
  const artistMax = Math.max(1, ranking.entries[0]?.cents ?? 0);
  const earlier = months.slice(6);
  const renderMonths = (rows: MonthlyArtistCost[]) => <ol className="grid grid-cols-1 gap-2 min-[28rem]:grid-cols-2">
    {rows.map(row => <li key={row.month} className="min-w-0 space-y-2 rounded-lg border border-border/70 bg-background/50 p-2.5">
      <p className="text-sm font-semibold">{monthLabel.format(new Date(row.month + "-01T00:00:00Z"))}</p>
      <AmountBar amount={row.paid} metric="paid" maximum={monthMax} />
      <AmountBar amount={row.listed} metric="listed" maximum={monthMax} />
    </li>)}
  </ol>;
  return <section aria-label="Artist cost charts" className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <figure className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <figcaption>
        <h2 className="font-semibold">Costs by month</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Months with recorded amounts, grouped by show date.</p>
      </figcaption>
      {months.length ? renderMonths(months.slice(0, 6)) : <p className="text-sm text-muted-foreground">No fees or verified payments in this range.</p>}
      {earlier.length > 0 && <details>
        <summary className="mb-2 cursor-pointer text-sm font-medium text-primary">Show {earlier.length} earlier {earlier.length === 1 ? "month" : "months"}</summary>
        {renderMonths(earlier)}
      </details>}
    </figure>
    <figure className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <figcaption>
        <h2 className="font-semibold">{ranking.metric === "paid" ? "Top artists by confirmed pay" : "Top artists by listed fees"}</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{ranking.metric === "paid"
          ? "Up to six artists with the highest verified totals."
          : "No verified payments in this range. These amounts come from the calendar."}</p>
      </figcaption>
      {ranking.entries.length ? <ol className="space-y-3">
        {ranking.entries.map(row => <li key={row.artist} className="min-w-0 space-y-1">
          <p className="text-sm font-medium break-words">{row.artist}</p>
          <AmountBar amount={row} metric={ranking.metric} maximum={artistMax} />
          <p className="text-xs text-muted-foreground">{row.count} {row.count === 1 ? "show" : "shows"} with {ranking.metric === "paid" ? "confirmed pay" : "listed fees"}
            {" · "}{dollars.format(row.cents / row.count / 100)} avg. per show</p>
        </li>)}
      </ol> : <p className="text-sm text-muted-foreground">No artists with recorded amounts in this range.</p>}
    </figure>
  </section>;
}
