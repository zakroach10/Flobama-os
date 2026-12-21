export const SUGGESTIONS_PATH = "/workspace/suggestions";
export const SUGGESTION_STATUS = ["pending", "approved", "declined", "roadmap"] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUS)[number];
export const SUGGESTION_LABELS: Record<SuggestionStatus, string> = {
  pending: "Needs review",
  approved: "Approved",
  declined: "Declined",
  roadmap: "Roadmap",
};
export const SUGGESTION_DECISIONS = ["approved", "declined", "roadmap"] as const;
export type SuggestionDecision = (typeof SUGGESTION_DECISIONS)[number];
export const SUGGESTION_ACTION_LABELS: Record<SuggestionDecision, string> = {
  approved: "Approve",
  declined: "Decline",
  roadmap: "Add to roadmap",
};

export function isSuggestionStatus(value: unknown): value is SuggestionStatus {
  return typeof value === "string" && (SUGGESTION_STATUS as readonly string[]).includes(value);
}

export function isSuggestionDecision(value: unknown): value is SuggestionDecision {
  return typeof value === "string" && (SUGGESTION_DECISIONS as readonly string[]).includes(value);
}

export function isSuggestionId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function parseSuggestion(form: FormData) {
  const title = form.get("title");
  const details = form.get("details");
  if (typeof title !== "string" || typeof details !== "string") return null;
  const trimmed = { title: title.trim(), details: details.trim() };
  if (!trimmed.title || trimmed.title.length > 100 || !trimmed.details || trimmed.details.length > 2000 ||
    [trimmed.title, trimmed.details].some((value) => value.includes("\0"))) return null;
  return trimmed;
}

export type SuggestionActionState = { message: string; kind: "idle" | "success" | "error" };
