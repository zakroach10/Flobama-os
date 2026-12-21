"use server";

import { revalidatePath } from "next/cache";
import { canReviewSuggestions, canSubmitSuggestions } from "@/lib/auth/suggestions";
import { requireStaff } from "@/lib/auth/staff";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { isSuggestionDecision, isSuggestionId, isSuggestionStatus, parseSuggestion,
  SUGGESTIONS_PATH, type SuggestionActionState } from "@/lib/suggestions";

const fail = (message: string): SuggestionActionState => ({ kind: "error", message });
const done = (message: string): SuggestionActionState => ({ kind: "success", message });

export async function submitStaffSuggestion(_: SuggestionActionState, form: FormData): Promise<SuggestionActionState> {
  const staff = await requireStaff();
  if (!canSubmitSuggestions(staff)) return fail("You don’t have access to submit a suggestion.");
  const id = form.get("id");
  const input = parseSuggestion(form);
  if (!isSuggestionId(id) || !input) return fail("Enter a title and describe your suggestion.");
  const db = createServiceRoleClient();
  if (!db) return fail("Suggestions are unavailable right now.");
  const { error } = await db.from("staff_suggestions").insert({
    id, venue_id: staff.venue.id, submitted_by: staff.userId, ...input,
  });
  if (error) {
    if (error.code !== "23505") return fail("Couldn’t send your suggestion. Try again.");
    const { data } = await db.from("staff_suggestions").select("id")
      .eq("id", id).eq("venue_id", staff.venue.id).eq("submitted_by", staff.userId)
      .eq("title", input.title).eq("details", input.details).maybeSingle();
    if (!data) return fail("Couldn’t send your suggestion. Reload to try again.");
  }
  revalidatePath(SUGGESTIONS_PATH);
  return done("Suggestion sent for review.");
}

export async function reviewStaffSuggestion(_: SuggestionActionState, form: FormData): Promise<SuggestionActionState> {
  const staff = await requireStaff();
  if (!canReviewSuggestions(staff)) return fail("You don’t have access to review suggestions.");
  const id = form.get("id");
  const status = form.get("decision");
  const previous = form.get("previous");
  if (!isSuggestionId(id) || !isSuggestionDecision(status) || !isSuggestionStatus(previous) ||
    (previous !== "pending" && !(previous === "approved" && status === "roadmap"))) {
    return fail("Choose an available decision.");
  }
  const db = createServiceRoleClient();
  if (!db) return fail("Suggestions are unavailable right now.");
  const { error, data } = await db.from("staff_suggestions")
    .update({ status, reviewed_by: staff.userId, reviewed_at: new Date().toISOString() })
    .eq("id", id).eq("venue_id", staff.venue.id).eq("status", previous)
    .select("id").maybeSingle();
  if (error) return fail("Couldn’t save the decision. Try again.");
  if (!data) return fail("This suggestion changed. Refresh to see its current status.");
  revalidatePath(SUGGESTIONS_PATH);
  return done(status === "roadmap" ? "Added to the roadmap." : "Decision saved.");
}
