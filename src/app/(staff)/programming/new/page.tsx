import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { EventForm } from "@/components/events/event-form";
import { getEventById } from "@/lib/queries/events";
import { searchActiveArtists } from "@/lib/queries/artists";
import { canManageProgramming } from "@/lib/auth/permissions";
import { eventDialogHref, newEventDefaults } from "@/lib/events/create-event-dialog";
import { toVenueDateInput, toVenueTimeInput } from "@/lib/timezone";
import { ErrorState } from "@/components/states";
import type { EventFormInput } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

export default async function NewEventPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login");
  if (!canManageProgramming(context.role)) redirect("/programming");
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login");

  const params = await searchParams;
  if (!params.from) redirect(eventDialogHref("/programming",{},true));
  const { artists } = await searchActiveArtists(supabase, context.venue.id, "");
  let defaults: EventFormInput = newEventDefaults(context.venue.timezone);
  let isDuplicate = false;

  if (params.from) {
    const { event, error } = await getEventById(supabase, params.from);
    if (error) {
      return <ErrorState title="Could not duplicate" description={error} />;
    }
    if (event && event.venue_id === context.venue.id) {
      isDuplicate = true;
      defaults = {
        title: event.title,
        eventType: event.event_type,
        startDate: toVenueDateInput(event.starts_at, context.venue.timezone),
        startTime: toVenueTimeInput(event.starts_at, context.venue.timezone),
        endDate: toVenueDateInput(event.ends_at, context.venue.timezone),
        endTime: toVenueTimeInput(event.ends_at, context.venue.timezone),
        locationLabel: event.location_label ?? "",
        publicDescription: event.public_description ?? "",
        internalNotes: event.internal_notes ?? "",
        status: "draft",
        visibility: event.visibility,
        featured: false,
        isTicketed: event.is_ticketed,
        ticketUrl: event.ticket_url ?? "",
        coverLabel: event.cover_label ?? "",
        artistIds: event.event_artists.map((row) => row.artist_id),
        timeZone: context.venue.timezone,
        isDuplicateDraft: true,
        datesReviewed: false,
      };
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{isDuplicate ? "Duplicate event" : "New event"}</h1>
        <p className="text-muted-foreground">
          {isDuplicate
            ? "Copied from an existing record. It starts as a draft until you publish."
            : "Schedule a show in the venue timezone."}
        </p>
      </div>
      <EventForm
        defaultValues={defaults}
        artists={artists}
        timeZone={context.venue.timezone}
        isDuplicate={isDuplicate}
      />
    </div>
  );
}
