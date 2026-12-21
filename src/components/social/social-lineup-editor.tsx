"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  cleanSocialLineup, SOCIAL_LINEUP_INFO_LIMIT, SOCIAL_LINEUP_NAME_LIMIT, type SocialLineupEdit,
} from "@/lib/screens/social-lineup";
import type { WeekSlideDay } from "@/lib/screens/week";

export function SocialLineupEditor({ days, onApply, disabled, children }: {
  days: WeekSlideDay[];
  onApply: (value: SocialLineupEdit[]) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Record<string, SocialLineupEdit>>({});
  const [last, setLast] = useState("[]");
  const edits = cleanSocialLineup(Object.values(draft));
  const changed = JSON.stringify(edits) !== last;
  const savedCount = (JSON.parse(last) as SocialLineupEdit[]).length;
  function update(eventId: string, patch: Partial<SocialLineupEdit>) {
    setDraft((previous) => ({ ...previous, [eventId]: { ...previous[eventId], ...patch, id: eventId } }));
  }

  return (
    <details className="rounded-xl border bg-card px-4 py-2">
      <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">
        Edit lineup text{savedCount ? ` (${savedCount} customized)` : ""}
      </summary>
      <fieldset disabled={disabled} aria-describedby={id} className="space-y-3 pb-3">
        <p id={id} className="text-sm text-muted-foreground">
          Edit how each show looks on this graphic. Leave a field blank to use Show Schedule. Nothing here changes the actual event.
        </p>
        {children}
        {!days.length ? <p className="text-sm text-muted-foreground">No published shows this week.</p> : (
          <ol className="space-y-3">
            {days.flatMap((day) => day.events.map((event) => {
              const row = draft[event.id];
              return (
                <li key={event.id} className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm font-semibold">{event.name}</p>
                  <p className="text-xs text-muted-foreground">{day.weekday}, {day.dateLabel} · {event.time}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium">
                      Display name
                      <Input placeholder={event.name} maxLength={SOCIAL_LINEUP_NAME_LIMIT} value={row?.name ?? ""}
                        onChange={(e) => update(event.id, { name: e.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium">
                      Date/time line
                      <Input placeholder={`${day.dateLabel} · ${event.time}`} maxLength={SOCIAL_LINEUP_INFO_LIMIT} value={row?.info ?? ""}
                        disabled={row?.hideDetails} onChange={(e) => update(event.id, { info: e.target.value })} />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <label className="inline-flex min-h-10 items-center gap-2 text-xs font-medium">
                      <input type="checkbox" checked={Boolean(row?.hideDetails)}
                        onChange={(e) => update(event.id, { hideDetails: e.target.checked ? true : undefined })} />
                      Hide date/time line
                    </label>
                    {row && <button className="py-2 text-xs underline" type="button" onClick={() => setDraft((previous) => {
                      const next = { ...previous };
                      delete next[event.id];
                      return next;
                    })}>Reset this show</button>}
                  </div>
                </li>
              );
            }))}
          </ol>
        )}
        {days.length > 0 && <Button type="button" variant="outline" disabled={!changed} onClick={() => {
          setLast(JSON.stringify(edits));
          onApply(edits);
        }}>Apply lineup edits</Button>}
        <p className="text-xs text-muted-foreground" role="status">{changed ? "Unapplied edits. Apply them to update the preview and download." : savedCount ? "Preview and downloads use your edited lineup." : ""}</p>
      </fieldset>
    </details>
  );
}
