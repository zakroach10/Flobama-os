import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReviewSuggestion, SuggestionForm } from "@/components/suggestions/suggestion-forms";
import { ErrorState } from "@/components/states";
import { canReviewSuggestions, canSubmitSuggestions } from "@/lib/auth/suggestions";
import { requireStaff } from "@/lib/auth/staff";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { isSuggestionStatus, SUGGESTION_LABELS, SUGGESTION_STATUS, SUGGESTIONS_PATH } from "@/lib/suggestions";
import { cn } from "@/lib/utils";

export const metadata = { title: "Suggestions · FloBama OS" };

const PAGE_SIZE = 20;
const dateLabel = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium", timeZone: "America/Chicago",
});

export default async function StaffSuggestionsPage({ searchParams }: {
  searchParams: Promise<{ view?: string; page?: string }>;
}) {
  const staff = await requireStaff();
  if (!canSubmitSuggestions(staff)) notFound();
  const review = canReviewSuggestions(staff);
  const params = await searchParams;
  const view = review && isSuggestionStatus(params.view) ? params.view : "pending";
  const page = typeof params.page === "string" && /^\d{1,5}$/.test(params.page)
    ? Math.max(1, Number(params.page)) : 1;
  const href = (nextPage: number) => `${SUGGESTIONS_PATH}?view=${view}&page=${nextPage}`;
  const db = createServiceRoleClient();
  const base = db?.from("staff_suggestions").select("id,title,details,status,created_at")
    .eq("venue_id", staff.venue.id).order("created_at", { ascending: false }).order("id")
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const result = base ? await (review ? base.eq("status", view) : base.eq("submitted_by", staff.userId)) : null;
  const suggestions = result?.data?.slice(0, PAGE_SIZE) ?? [];

  return (
    <section className="mx-auto w-full max-w-6xl space-y-5 pb-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Suggestions</h1>
        <p className="text-sm text-muted-foreground">Share an idea or flag something that could work better in FloBama OS.</p>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <SuggestionForm initialId={randomUUID()} />
        <section aria-label={review ? "Review suggestions" : "Your suggestions"} className="min-w-0 space-y-3">
          <h2 className="text-lg font-semibold">{review ? "Review suggestions" : "Your suggestions"}</h2>
          {review && (
            <nav aria-label="Suggestion status" className="flex flex-wrap gap-2">
              {SUGGESTION_STATUS.map((status) => (
                <Link key={status} href={`${SUGGESTIONS_PATH}?view=${status}`}
                  aria-current={view === status ? "page" : undefined}
                  className={cn("inline-flex min-h-9 items-center rounded-full border px-3 text-sm",
                    view === status ? "border-primary/40 bg-primary/10 font-semibold text-primary" : "bg-card text-muted-foreground hover:text-foreground")}>
                  {SUGGESTION_LABELS[status]}
                </Link>
              ))}
            </nav>
          )}
          {!result || result.error ? (
            <ErrorState title="Couldn’t load suggestions" description="Refresh this page to try again." />
          ) : suggestions.length === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
              {review ? "Nothing in this list yet." : "You haven’t sent any suggestions yet."}
            </p>
          ) : (
            <ul className="space-y-3">
              {suggestions.map((suggestion) => (
                <li key={suggestion.id} className="rounded-xl border bg-card p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{suggestion.title}</h3>
                    <p className="text-xs text-muted-foreground">{SUGGESTION_LABELS[suggestion.status]} · {dateLabel.format(new Date(suggestion.created_at))}</p>
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{suggestion.details}</p>
                  {review && <ReviewSuggestion id={suggestion.id} status={suggestion.status} />}
                </li>
              ))}
            </ul>
          )}
          {(page > 1 || (result?.data?.length ?? 0) > PAGE_SIZE) && (
            <nav className="flex gap-4 text-sm" aria-label="Suggestion pages">
              {page > 1 && <Link className="py-2 underline" href={href(page - 1)}>Previous</Link>}
              {(result?.data?.length ?? 0) > PAGE_SIZE && <Link className="py-2 underline" href={href(page + 1)}>Next</Link>}
            </nav>
          )}
        </section>
      </div>
    </section>
  );
}
