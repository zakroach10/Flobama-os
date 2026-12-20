import Link from "next/link";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { BandSubmissionsList } from "@/components/booking/band-submissions-list";
import type { BookingKind, BookingRecord } from "@/lib/ghl/objects";
import { BOOKING_KIND_META } from "@/lib/ghl/objects";

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function BookingInbox({
  kind,
  configured,
  records,
  statusOptions,
  query,
  status,
  error,
  warning,
}: {
  kind: BookingKind;
  configured: boolean;
  records: BookingRecord[];
  statusOptions: string[];
  query: string;
  status: string;
  error?: string;
  warning?: string;
}) {
  const meta = BOOKING_KIND_META[kind];
  const bandList = kind === "band_submission";

  if (!configured) {
    return (
      <EmptyState
        title="GoHighLevel is not connected"
        description="Set GHL_PRIVATE_TOKEN and GHL_LOCATION_ID on the server (Vercel or .env.local) to load Band Submission and Private events records. The token never appears in the browser."
        actionHref="/settings"
        actionLabel="Open settings"
      />
    );
  }

  return (
    <div className="space-y-4">
      {error ? <ErrorState title="Could not load records" description={error} /> : null}
      {warning ? <p role="status" className="text-sm text-muted-foreground">{warning}</p> : null}
      <form className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-xl border bg-card p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:gap-3 sm:p-4" method="get">
        <Input
          name="q"
          defaultValue={query}
          placeholder={bandList ? "Search band submissions" : "Search records"}
          className="col-span-2 min-h-11 min-w-0 text-base sm:col-span-1"
          aria-label="Search"
        />
        <select
          name="status"
          defaultValue={status || "all"}
          className="h-11 min-w-0 rounded-lg border border-input bg-transparent px-2 text-base sm:px-3 sm:text-sm"
          aria-label="Status"
        >
          <option value="all">All statuses</option>
          {statusOptions.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <button type="submit" className="min-h-11 rounded-lg border border-input bg-background px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2">
          Filter
        </button>
      </form>
      {records.length > 0 ? (
        <p className="text-sm text-muted-foreground">Open a record for verified contact details{bandList ? " and booking fit analysis" : ""}.</p>
      ) : null}
      {records.length === 0 && !error ? (
        <EmptyState
          title={`No ${meta.plural.toLowerCase()}`}
          description="GoHighLevel is the source of truth. New submissions appear here after you refresh this page."
        />
      ) : bandList ? (
        <BandSubmissionsList records={records} />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {records.map((record) => (
            <li key={record.id}>
              <Link href={`${meta.href}/${record.id}`}
                className="flex min-h-11 min-w-0 flex-col gap-2 px-3 py-3 [overflow-wrap:anywhere] hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] sm:flex-row sm:items-start sm:justify-between sm:px-4">
                <div className="min-w-0">
                  <p className="font-medium">{record.displayName}</p>
                  {record.requestedDates ? <p className="text-sm text-muted-foreground">{record.requestedDates}</p> : null}
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
                  {record.status ? <Badge variant="secondary" className="h-auto max-w-full whitespace-normal">{record.status}</Badge> : null}
                  <span className="text-xs text-muted-foreground">{formatWhen(record.updatedAt)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
