import Link from "next/link";
import { CreateEventDialog } from "@/components/events/create-event-dialog";
import { searchActiveArtists } from "@/lib/queries/artists";
import { ADD_EVENT_QUERY, eventDialogHref, newEventDefaults, type EventDialogParams } from "@/lib/events/create-event-dialog";
import { ChevronDown } from "lucide-react";
import { redirect } from "next/navigation";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { getStaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { listEvents, artistNames } from "@/lib/queries/events";
import { parseEventListFilters } from "@/lib/queries/filters";
import { EVENT_PAGE_SIZE, EVENT_STATUS_LABELS, EVENT_TYPE_LABELS } from "@/lib/constants";
import { formatVenueDateTime } from "@/lib/timezone";
import { canManageProgramming } from "@/lib/auth/permissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/states";
import { ImportEventsCsvButton } from "@/components/events/import-events-csv";
import { ProgrammingEventList } from "@/components/events/programming-list";
import { ImportLegacyButton } from "@/components/events/import-legacy-button";
import { DownloadWeekSocialButton, ExportWeekSocialButton } from "@/components/print/export-week-social-button";
import { PrintWeekFlyerButton } from "@/components/print/print-week-flyer-button";

export const dynamic = "force-dynamic";

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<EventDialogParams>;
}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login");
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login");

  const params = await searchParams;
  const filters = parseEventListFilters(params, EVENT_PAGE_SIZE, context.venue.timezone);
  const { events, count, error } = await listEvents(
    supabase,
    context.venue.id,
    filters,
    new Date().toISOString(),
  );
  const totalPages = Math.max(1, Math.ceil(count / EVENT_PAGE_SIZE));
  const window = filters.window;
  const q = typeof params.q === "string" ? params.q : "";
  const canAdd = canManageProgramming(context.role) && context.menus.includes("programming");
  const openAdd = canAdd && params[ADD_EVENT_QUERY] === "1";
  const addHref = eventDialogHref("/programming",params,true);
  const addArtists = openAdd ? (await searchActiveArtists(supabase,context.venue.id,"")).artists : [];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 sm:space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Show Schedule</h1>
          <p className="hidden text-muted-foreground sm:block">Find, add, and update shows at {context.venue.name}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DownloadWeekSocialButton />
          {canViewBandCosts(context) && <Button variant="outline" render={<Link href="/programming/history" />}>Artist costs</Button>}
          {canAdd && <Button render={<Link href={addHref} scroll={false} prefetch={false} />}>Add event</Button>}
        </div>
      </header>
      {openAdd && <CreateEventDialog defaults={newEventDefaults(context.venue.timezone)} artists={addArtists}
        closeHref={eventDialogHref("/programming",params,false)} />}
      <details className="group rounded-lg border bg-card px-3 py-1">
        <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium">Print, export & import<ChevronDown aria-hidden="true" className="ml-auto size-4 transition-transform group-open:rotate-180" /></summary>
        <div className="flex flex-wrap gap-2 pb-3">
          <PrintWeekFlyerButton />
          <ExportWeekSocialButton />
          {canManageProgramming(context.role) ? <><ImportEventsCsvButton /><ImportLegacyButton /></> : null}
        </div>
      </details>

      <form className="grid gap-2.5 rounded-xl border bg-card p-3 sm:p-4" method="get">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <Input name="q" defaultValue={q} placeholder="Search title or artist" className="min-w-0" aria-label="Search events" />
          <Button type="submit" variant="outline">Search</Button>
        </div>
        <details className="group" open={window !== "upcoming" || filters.status !== "all" || filters.eventType !== "all" || Boolean(filters.fromDate || filters.toDate) || undefined}>
          <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-muted-foreground">Date & status filters<ChevronDown aria-hidden="true" className="ml-auto size-4 transition-transform group-open:rotate-180" /></summary>
          <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-3">
        <select name="window" defaultValue={window} className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm" aria-label="Event window">
          <option value="upcoming">Upcoming</option>
          <option value="past">Past</option>
          <option value="cancelled">Cancelled</option>
          <option value="archived">Archived</option>
        </select>
        <select name="status" defaultValue={filters.status} className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm" aria-label="Status">
          <option value="all">All statuses</option>
          {Object.entries(EVENT_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select name="eventType" defaultValue={filters.eventType} className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm" aria-label="Event type">
          <option value="all">All types</option>
          {Object.entries(EVENT_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
          </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-sm">
            From
            <Input type="date" name="from" defaultValue={filters.fromDate ?? ""} className="mt-1 min-w-0" />
          </label>
          <label className="text-sm">
            To
            <Input type="date" name="to" defaultValue={filters.toDate ?? ""} className="mt-1 min-w-0" />
          </label>
        </div>
        <Button type="submit" variant="outline" className="mt-2 w-full sm:w-auto">Apply filters</Button>
        </details>
      </form>

      {error ? (
        <ErrorState title="Could not load events" description={error} />
      ) : events.length === 0 ? (
        q || filters.status !== "all" || filters.eventType !== "all" || filters.fromDate || filters.toDate || window !== "upcoming" ? (
          <EmptyState title="No matching events" description="Nothing matches these filters. Clear search or switch windows." />
        ) : (
          <EmptyState
            title="No upcoming events"
            description="Add a show and it’ll appear here."
            actionHref={canAdd ? addHref : undefined}
            actionLabel={canAdd ? "Add event" : undefined}
          />
        )
      ) : (
        <>
          <ProgrammingEventList
            canEdit={canManageProgramming(context.role)}
            archivedView={window === "archived"}
            events={events.map((event) => ({
              id: event.id,
              title: event.title,
              whenLabel: formatVenueDateTime(event.starts_at, context.venue.timezone),
              artists: artistNames(event),
              eventType: event.event_type,
              status: event.status,
              visibility: event.visibility,
              featured: event.featured,
              archived: Boolean(event.archived_at),
            }))}
          />

          {totalPages > 1 ? (
            <Pagination page={filters.page} totalPages={totalPages} params={params} />
          ) : null}
        </>
      )}
    </div>
  );
}

function Pagination({
  page,
  totalPages,
  params,
}: {
  page: number;
  totalPages: number;
  params: Record<string, string | string[] | undefined>;
}) {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" || value === undefined) continue;
    query[key] = Array.isArray(value) ? value[0] : value;
  }
  const prev = new URLSearchParams(query);
  const next = new URLSearchParams(query);
  prev.set("page", String(Math.max(1, page - 1)));
  next.set("page", String(Math.min(totalPages, page + 1)));
  return (
    <div className="flex items-center justify-between gap-3">
      <Button variant="outline" disabled={page <= 1} render={<Link href={`/programming?${prev.toString()}`} />}>
        Previous
      </Button>
      <p className="text-sm text-muted-foreground">
        Page {page} of {totalPages}
      </p>
      <Button variant="outline" disabled={page >= totalPages} render={<Link href={`/programming?${next.toString()}`} />}>
        Next
      </Button>
    </div>
  );
}
