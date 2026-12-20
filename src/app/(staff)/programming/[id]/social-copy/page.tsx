import { notFound, redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getEventById, artistNames } from "@/lib/queries/events";
import { EventPageHeader } from "@/components/events/event-page-header";
import { FacebookCopyPanel } from "@/components/events/facebook-copy-panel";
import { ErrorState } from "@/components/states";

export const dynamic = "force-dynamic";

export default async function EventSocialCopyPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login");
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login");
  const { id } = await params;
  const { event, error } = await getEventById(supabase, id);
  if (error) return <ErrorState title="Could not load event" description={error} />;
  if (!event || event.venue_id !== context.venue.id) notFound();

  const names = artistNames(event);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <EventPageHeader event={event} current="social-copy" />
      <FacebookCopyPanel
        artistIds={[...event.event_artists]
          .sort((a, b) => a.display_order - b.display_order)
          .map((row) => row.artist_id)}
        source={{
          title: event.title,
          publicDescription: event.public_description,
          startsAt: event.starts_at,
          endsAt: event.ends_at,
          timeZone: context.venue.timezone,
          locationLabel: event.location_label,
          venueName: context.venue.name,
          hosts: names,
          ticketUrl: event.ticket_url,
          coverLabel: event.cover_label,
          isTicketed: event.is_ticketed,
          eventType: event.event_type,
        }}
      />
    </div>
  );
}
