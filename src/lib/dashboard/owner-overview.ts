import type { EventRow } from "@/lib/queries/events";
import type { DashboardData } from "@/lib/queries/dashboard";

export function ownerShowSummary(today: readonly EventRow[], upcoming: readonly EventRow[], now: Date) {
  const when = now.getTime();
  const published = [...new Map([...today, ...upcoming]
    .filter((show) => show.status === "published")
    .map((show) => [show.id, show])).values()]
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  return {
    inProgress: published.find((event) => Date.parse(event.starts_at) <= when && Date.parse(event.ends_at) > when),
    next: published.find((event) => Date.parse(event.starts_at) > when),
  };
}

export function ownerProgrammingAttention(data: Pick<DashboardData, "draftEvents" | "liveMusicMissingArtists" | "artistsMissingLogos">) {
  const grouped = new Map<string, { id: string; title: string; startsAt: string; issues: string[]; logoArtistId?: string }>();
  function add(id: string, title: string, startsAt: string, issue: string, logoArtistId?: string) {
    const entry = grouped.get(id) ?? { id, title, startsAt, issues: [] };
    if (!entry.issues.includes(issue)) entry.issues.push(issue);
    if (logoArtistId && !entry.logoArtistId) entry.logoArtistId = logoArtistId;
    grouped.set(id, entry);
  }
  for (const event of data.draftEvents) add(event.id, event.title, event.starts_at, "Unpublished draft");
  for (const event of data.liveMusicMissingArtists) add(event.id, event.title, event.starts_at, "No artist assigned");
  for (const logo of data.artistsMissingLogos) add(logo.eventId, logo.eventTitle, logo.startsAt, `Logo needed: ${logo.artistName}`, logo.artistId);
  return [...grouped.values()].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
