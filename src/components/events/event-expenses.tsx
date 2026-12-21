"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import type { FormEvent } from "react";
import { saveEventExpense } from "@/actions/event-expenses";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { editableUsdCents } from "@/lib/events/band-costs";
import type { EventExpense } from "@/lib/events/event-expenses";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => usd.format(cents / 100);

type Editor = { kind: "add" } | { kind: "edit" | "remove"; row: EventExpense };

export function EventExpenses({ eventId, initial }: { eventId: string; initial: EventExpense[] }) {
  const [rows, setRows] = useState(initial);
  const [editor, setEditor] = useState<Editor>({ kind: "add" });
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [pending, start] = useTransition();
  const addId = useRef<string | null>(null);
  const editorForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (editor.kind !== "add") editorForm.current?.querySelector<HTMLElement>(
      editor.kind === "edit" ? "input" : "button[type=submit]",
    )?.focus();
  }, [editor]);

  const titleField = useId();
  const amountField = useId();

  function choose(next: Editor) {
    setEditor(next);
    setTitle(next.kind === "edit" ? next.row.title : "");
    setAmount(next.kind === "edit" ? editableUsdCents(next.row.amount_cents) : "");
    addId.current = null;
    setMessage(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setMessage(undefined);
    start(async () => {
      try {
        const input = editor.kind === "add"
          ? { operation: editor.kind, eventId, id: addId.current ??= crypto.randomUUID(), title, amount }
          : editor.kind === "edit"
            ? { operation: editor.kind, eventId, id: editor.row.id, expectedUpdatedAt: editor.row.updated_at, title, amount }
            : { operation: editor.kind, eventId, id: editor.row.id, expectedUpdatedAt: editor.row.updated_at };
        const result = await saveEventExpense(input);
        if (!result.ok) {
          setMessage({ ok: false, text: result.message });
          return;
        }
        const { row } = result;
        setRows((current) => {
          if (editor.kind === "remove") return current.filter((item) => item.id !== row.id);
          return current.some((item) => item.id === row.id)
            ? current.map((item) => item.id === row.id ? row : item)
            : [...current, row];
        });
        choose({ kind: "add" });
        setMessage({ ok: true, text: editor.kind === "remove" ? "Expense removed." : "Expense saved." });
      } catch {
        setMessage({ ok: false, text: "Could not save the change. Try again." });
      }
    });
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4" aria-labelledby="event-expenses-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="event-expenses-heading" className="text-lg font-semibold">Other event expenses</h3>
        <p className="text-sm"><span className="text-muted-foreground">Expense total </span>
          <strong className="tabular-nums">{money(rows.reduce((sum, row) => sum + row.amount_cents, 0))}</strong>
        </p>
      </div>
      <p className="text-sm text-muted-foreground">Track rentals, equipment, and other costs here. Band payments are listed separately.</p>
      {rows.length ? (
        <ul className="divide-y overflow-hidden rounded-lg border">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 flex-1 break-words text-sm font-medium">{row.title}</span>
              <span className="text-sm tabular-nums">{money(row.amount_cents)}</span>
              <div className="ml-auto flex gap-1">
                <Button type="button" variant="ghost" disabled={pending} aria-label={`Edit ${row.title}`}
                  onClick={() => choose({ kind: "edit", row })}>Edit</Button>
                <Button type="button" variant="ghost" disabled={pending} aria-label={`Remove ${row.title}`}
                  onClick={() => choose({ kind: "remove", row })}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No expenses added yet.</p>}
      <form ref={editorForm} onSubmit={submit} className="space-y-3" aria-label={`${editor.kind === "add" ? "Add" : editor.kind === "edit" ? "Edit" : "Remove"} expense`}>
        {editor.kind === "remove" ? (
          <p className="break-words text-sm">Remove <strong>{editor.row.title}</strong> ({money(editor.row.amount_cents)}) from this event’s total?</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <div className="space-y-1">
              <label htmlFor={titleField} className="text-sm font-medium">Expense title</label>
              <Input id={titleField} required maxLength={120} disabled={pending} value={title}
                placeholder="e.g. Stage rental" onChange={(e) => { addId.current = null; setTitle(e.target.value); }} />
            </div>
            <div className="space-y-1">
              <label htmlFor={amountField} className="text-sm font-medium">Amount (USD)</label>
              <Input id={amountField} required maxLength={16} inputMode="decimal" disabled={pending}
                value={amount} placeholder="0.00" onChange={(e) => { addId.current = null; setAmount(e.target.value); }} />
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant={editor.kind === "remove" ? "destructive" : "default"} disabled={pending}>
            {pending ? "Saving…" : editor.kind === "add" ? "Add expense" : editor.kind === "edit" ? "Save changes" : "Confirm removal"}
          </Button>
          {editor.kind !== "add" && <Button type="button" variant="outline" disabled={pending} onClick={() => choose({ kind: "add" })}>Cancel</Button>}
        </div>
        {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p>}
      </form>
    </section>
  );
}
