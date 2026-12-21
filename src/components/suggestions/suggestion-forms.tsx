"use client";

import { useActionState, useState } from "react";
import { LightbulbIcon } from "lucide-react";
import { submitStaffSuggestion, reviewStaffSuggestion } from "@/actions/staff-suggestions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SUGGESTION_ACTION_LABELS, SUGGESTION_DECISIONS, type SuggestionActionState,
  type SuggestionStatus } from "@/lib/suggestions";

const initial: SuggestionActionState = { kind: "idle", message: "" };

function Result({ state }: { state: SuggestionActionState }) {
  return state.message ? (
    <p role={state.kind === "error" ? "alert" : "status"} className={state.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
      {state.message}
    </p>
  ) : null;
}

export function SuggestionForm({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [state, action, pending] = useActionState(async (previous: SuggestionActionState, form: FormData) => {
    const result = await submitStaffSuggestion(previous, form);
    if (result.kind === "success") {
      setId(crypto.randomUUID());
      setTitle("");
      setDetails("");
    }
    return result;
  }, initial);
  return (
    <form action={action} className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex items-center gap-2 text-lg font-semibold"><LightbulbIcon className="size-5 text-primary" aria-hidden /> New suggestion</div>
      <input name="id" type="hidden" value={id} />
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Title</span>
        <Input name="title" disabled={pending} required maxLength={100} placeholder="e.g. Show the next act on the wall" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>What would you change?</span>
        <Textarea name="details" disabled={pending} required maxLength={2000} rows={4} placeholder="Tell us what would help and when you’d use it." value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      <p className="text-xs text-muted-foreground">For FloBama OS ideas and issues. Don’t include passwords or customer details.</p>
      <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send suggestion"}</Button>
      <Result state={state} />
    </form>
  );
}

export function ReviewSuggestion({ id, status }: { id: string; status: SuggestionStatus }) {
  const [state, action, pending] = useActionState(reviewStaffSuggestion, initial);
  const decisions = status === "pending" ? SUGGESTION_DECISIONS : status === "approved" ? (["roadmap"] as const) : [];
  if (!decisions.length) return null;
  return (
    <form action={action} className="mt-3 space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="previous" value={status} />
      <div className="flex flex-wrap gap-2">
        {decisions.map((decision) => (
          <Button key={decision} type="submit" name="decision" value={decision}
            variant={decision === "roadmap" ? "default" : "outline"} size="sm" disabled={pending}>
            {SUGGESTION_ACTION_LABELS[decision]}
          </Button>
        ))}
      </div>
      <Result state={state} />
    </form>
  );
}
