"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { updateBookingRecordAction } from "@/actions/booking";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import type { BookingKind, BookingRecord } from "@/lib/ghl/objects";

export function BookingRecordActions({ kind, record }: { kind: BookingKind; record: BookingRecord }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [field, setField] = useState<"status" | "notes" | null>(null);
  const [feedback, setFeedback] = useState<{ field: "status" | "notes"; ok: boolean; text: string } | null>(null);
  const [status, setStatus] = useState(record.status ?? "");
  const [notes, setNotes] = useState(record.notes ?? "");

  function save(event: FormEvent<HTMLFormElement>, target: "status" | "notes") {
    event.preventDefault();
    if (pending || (target === "status" ? status === (record.status ?? "") : notes === (record.notes ?? ""))) return;
    setField(target);
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await updateBookingRecordAction(kind, record.id, target === "status" ? { status } : { notes });
        setFeedback({ field: target, ok: result.ok, text: result.message });
        if (result.ok) router.refresh();
      } catch {
        setFeedback({ field: target, ok: false, text: "Could not confirm the save. Refresh this record before trying again." });
      } finally {
        setField(null);
      }
    });
  }

  function feedbackFor(target: "status" | "notes") {
    if (feedback?.field !== target) return null;
    return <p role={feedback.ok ? "status" : "alert"} className={`text-sm [overflow-wrap:anywhere] ${feedback.ok ? "text-muted-foreground" : "text-destructive"}`}>{feedback.text}</p>;
  }

  if (!record.statusFieldKey && !record.notesFieldKey) return null;

  return (
    <section id="booking-edit" tabIndex={-1} aria-labelledby="booking-edit-title"
      className="min-w-0 scroll-mt-20 space-y-5 rounded-xl border bg-card p-4">
      <h3 id="booking-edit-title" className="text-lg font-semibold">Update in GoHighLevel</h3>
      {record.statusFieldKey ? (
        <form aria-label="Update status" aria-busy={field === "status"} className="space-y-2" onSubmit={(event) => save(event, "status")}>
          <Label htmlFor="booking-status">Status / stage</Label>
          {record.statusOptions.length > 0 ? (
            <select id="booking-status" value={status} onChange={(event) => setStatus(event.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-base sm:text-sm">
              {!status ? <option value="" disabled>Choose a status</option> : null}
              {status && !record.statusOptions.includes(status) ? <option value={status}>{status}</option> : null}
              {record.statusOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          ) : (
            <input id="booking-status" value={status} onChange={(event) => setStatus(event.target.value)}
              className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-base sm:text-sm" />
          )}
          <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={pending || status === (record.status ?? "")}>
            {field === "status" ? "Saving status…" : "Save status"}
          </Button>
          {feedbackFor("status")}
        </form>
      ) : null}
      {record.notesFieldKey ? (
        <form aria-label="Update notes" aria-busy={field === "notes"} className="space-y-2" onSubmit={(event) => save(event, "notes")}>
          <Label htmlFor="booking-notes">Notes</Label>
          <Textarea id="booking-notes" value={notes} onChange={(event) => setNotes(event.target.value)} rows={4} className="w-full text-base sm:text-sm" />
          <Button type="submit" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={pending || notes === (record.notes ?? "")}>
            {field === "notes" ? "Saving notes…" : "Save notes"}
          </Button>
          {feedbackFor("notes")}
        </form>
      ) : null}
    </section>
  );
}
