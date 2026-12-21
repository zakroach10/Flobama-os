"use client";

import { useId, useRef, useState } from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  SOCIAL_ARTWORK_MAX_ADDITIONS, SOCIAL_ARTWORK_MAX_LABEL, SOCIAL_CLOSURE_MAX_LABEL,
  type SocialClosureDate,
} from "@/lib/screens/social-closures";

const TYPES = [
  { kind: "holiday", label: "Holiday" },
  { kind: "closed", label: "Closed date" },
  { kind: "event", label: "Event" },
] as const;

type Kind = typeof TYPES[number]["kind"];
export type SocialArtworkDraft = { key: number; kind: Kind; dateKey: string; label: string; time: string };
type SaveResult = { ok: boolean; message?: string };

export function SocialArtworkEntries({ dates, entries, onSave, disabled }: {
  dates: SocialClosureDate[];
  entries: SocialArtworkDraft[];
  onSave: (entries: SocialArtworkDraft[]) => Promise<SaveResult>;
  disabled: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [entry, setEntry] = useState<SocialArtworkDraft | null>(null);
  const [error, setError] = useState("");
  const nextKey = useRef(1);
  const panelId = useId();
  const choices = entry ? dates.filter((date) => {
    const others = entries.filter((item) => item.key !== entry.key && item.dateKey === date.dateKey);
    if (entry.kind === "holiday") return true;
    if (entry.kind === "event") return !others.some((item) => item.kind === "closed");
    return !date.hasShows && !others.some((item) => item.kind === "closed" || item.kind === "event");
  }) : [];
  const currentDate = choices.find((item) => item.dateKey === entry?.dateKey)?.dateKey || "";

  function choose(kind: Kind) {
    setError("");
    setEntry({ key: nextKey.current++, kind, dateKey: "", label: "", time: "" });
  }

  function close() {
    setAdding(false);
    setEntry(null);
    setError("");
  }

  async function save() {
    if (!entry || !currentDate || (entry.kind !== "closed" && !entry.label.trim()) || disabled) return;
    const clean = { ...entry, label: entry.label.trim().replace(/\s+/g, " ") };
    if (entries.some((item) => item.key !== entry.key && item.kind === clean.kind && item.dateKey === clean.dateKey
      && item.label.toUpperCase() === clean.label.toUpperCase() && item.time === clean.time)) {
      setError("That entry is already on this graphic.");
      return;
    }
    const existing = entries.some((item) => item.key === clean.key);
    const result = await onSave(existing
      ? entries.map((item) => item.key === clean.key ? clean : item)
      : [...entries, clean]);
    if (!result.ok) { setError(result.message || "Couldn’t update the graphic. Try again."); return; }
    close();
  }

  async function remove(key: number) {
    setError("");
    const result = await onSave(entries.filter((item) => item.key !== key));
    if (!result.ok) setError(result.message || "Couldn’t remove that entry. Try again.");
    else if (entry?.key === key) close();
  }

  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label="Artwork-only entries">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground">Only appears on this graphic. Doesn’t change your schedule or hours.</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={disabled || !dates.length}
          aria-label="Add holiday, closed date, or event" aria-expanded={adding} aria-controls={adding ? panelId : undefined}
          onClick={adding ? close : () => { setAdding(true); setEntry(null); setError(""); }}>
          <PlusIcon aria-hidden="true" /> Add holiday, closed date, or event
        </Button>
      </div>
      {!dates.length && <p className="text-xs text-muted-foreground">The show schedule is unavailable.</p>}
      {adding && (
        <div id={panelId} className="space-y-3 rounded-lg bg-muted/40 p-3">
          {!entry ? (
            <>
              <p className="text-xs font-medium">Choose what to add</p>
              <div className="flex flex-wrap gap-2">
                {TYPES.map(({ kind, label }) => (
                  <Button key={kind} variant="outline" type="button"
                    disabled={disabled || (kind !== "closed" && entries.filter((item) => item.kind !== "closed").length >= SOCIAL_ARTWORK_MAX_ADDITIONS)}
                    onClick={() => choose(kind)}>{label}</Button>
                ))}
                <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
              </div>
              {entries.filter((item) => item.kind !== "closed").length >= SOCIAL_ARTWORK_MAX_ADDITIONS &&
                <p className="text-xs text-muted-foreground">This graphic already has the maximum of six holidays or extra events.</p>}
            </>
          ) : (
            <>
              <p className="text-sm font-semibold">{TYPES.find((type) => type.kind === entry.kind)?.label}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="grid gap-1 text-xs font-medium">
                  Date
                  <select value={currentDate} onChange={(e) => setEntry({ ...entry, dateKey: e.target.value })}
                    className="h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm">
                    <option value="">Choose a date</option>
                    {choices.map((day) => <option key={day.dateKey} value={day.dateKey}>{day.label}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  {entry.kind === "closed" ? "Reason (optional)" : entry.kind === "holiday" ? "Holiday name" : "Event name"}
                  <Input value={entry.label} maxLength={entry.kind === "closed" ? SOCIAL_CLOSURE_MAX_LABEL : SOCIAL_ARTWORK_MAX_LABEL}
                    placeholder={entry.kind === "event" ? "e.g. Holiday Karaoke" : "e.g. Christmas Day"}
                    onChange={(e) => setEntry({ ...entry, label: e.target.value })} />
                </label>
                {entry.kind === "event" && (
                  <label className="grid max-w-xs gap-1 text-xs font-medium">
                    Time (optional, Florence time)
                    <Input type="time" value={entry.time} onChange={(e) => setEntry({ ...entry, time: e.target.value })} />
                  </label>
                )}
              </div>
              {entry.kind === "closed" && <p className="text-xs text-muted-foreground">Dates with published shows or added events can’t be marked closed.</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => void save()}
                  disabled={disabled || !currentDate || (entry.kind !== "closed" && !entry.label.trim())}>
                  {disabled ? "Saving…" : "Save to graphic"}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={close}>Cancel</Button>
              </div>
            </>
          )}
        </div>
      )}
      {entries.length > 0 && (
        <ul className="divide-y">
          {entries.map((item) => (
            <li key={item.key} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{item.label || "Closed"}</p>
                <p className="text-xs text-muted-foreground">
                  {TYPES.find((type) => type.kind === item.kind)?.label} · {dates.find((date) => date.dateKey === item.dateKey)?.label || item.dateKey}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button type="button" className="min-h-10 text-xs underline" disabled={disabled}
                  aria-label={`Edit ${item.label || "closed date"}`}
                  onClick={() => { setAdding(true); setEntry(item); setError(""); }}>Edit</button>
                <button type="button" className="min-h-10 text-xs underline" disabled={disabled}
                  aria-label={`Remove ${item.label || "closed date"}`} onClick={() => void remove(item.key)}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </section>
  );
}
