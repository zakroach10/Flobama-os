export type FoodChallengeAttemptStatus = "in_progress" | "won" | "lost";

export type FoodChallengeBlockReason = "missing_tag" | "in_progress" | "completed" | "venue_busy" | "unconfirmed";

export function foodChallengeStartEligibility(input: {
  hasWaiverTag: boolean;
  tagConfirmed: boolean;
  contactId: string;
  attemptStatus: FoodChallengeAttemptStatus | null;
  openContactId: string | null;
}): { start: true } | { start: false; reason: FoodChallengeBlockReason } {
  if (!input.tagConfirmed) return { start: false, reason: "unconfirmed" };
  if (!input.hasWaiverTag) return { start: false, reason: "missing_tag" };
  if (input.attemptStatus === "in_progress") return { start: false, reason: "in_progress" };
  if (input.attemptStatus === "won" || input.attemptStatus === "lost") {
    return { start: false, reason: "completed" };
  }
  if (input.openContactId && input.openContactId !== input.contactId) {
    return { start: false, reason: "venue_busy" };
  }
  return { start: true };
}
