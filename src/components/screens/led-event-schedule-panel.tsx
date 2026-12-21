"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDaysIcon, ChevronDownIcon } from "lucide-react";
import { addLedEventScheduleAction, prepareLedEventScheduleAction } from "@/actions/led-event-schedule";
import { Button } from "@/components/ui/button";
import { LED_SCHEDULE_IMAGE_ROUTE, type LedScheduleWeek } from "@/lib/screens/led-event-schedule";

type Preview = Extract<Awaited<ReturnType<typeof prepareLedEventScheduleAction>>, { ok: true }>;

export function LedEventSchedulePanel() {
  const router = useRouter();
  const [week, setWeek] = useState<LedScheduleWeek>("this");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [page, setPage] = useState(1);
  const [imageState, setImageState] = useState<"loading" | "loaded" | "error">("loading");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [previewCount, setPreviewCount] = useState(0);

  function changeWeek(value: LedScheduleWeek) {
    setWeek(value);
    setPreview(null);
    setMessage(null);
  }

  function loadPreview() {
    setPreview(null);
    setMessage(null);
    setPage(1);
    setImageState("loading");
    setPreviewCount((value) => value + 1);
    startTransition(async () => {
      try {
        const result = await prepareLedEventScheduleAction(week);
        if (result.ok) setPreview(result);
        else setMessage({ text: result.message, error: true });
      } catch {
        setMessage({ text: "The preview didn’t load. Try again.", error: true });
      }
    });
  }

  function saveSlides() {
    if (!preview) return;
    setSaving(true);
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await addLedEventScheduleAction(week, preview.revision);
        setMessage({ text: result.message, error: !result.ok });
        if ("refreshPreview" in result) setPreview(null);
        router.refresh();
      } catch {
        setMessage({ text: "Couldn’t finish saving the slides. Try again.", error: true });
      } finally {
        setSaving(false);
      }
    });
  }

  function step(delta: -1 | 1) {
    if (!preview || page + delta < 1 || page + delta > preview.pageCount) return;
    setImageState("loading");
    setPage(page + delta);
  }

  const previewUrl = preview ? `${LED_SCHEDULE_IMAGE_ROUTE}?${new URLSearchParams({
    week, revision: preview.revision, page: String(page), preview: String(previewCount),
  })}` : null;

  return (
    <details className="group rounded-xl border bg-card text-card-foreground">
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-3 font-semibold marker:content-none [&::-webkit-details-marker]:hidden">
        <CalendarDaysIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="flex-1">Add Event Schedule slides</span>
        <span className="text-xs font-medium text-muted-foreground">From Show Schedule</span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-4 border-t p-4">
        <p className="text-sm text-muted-foreground">
          Turn published shows into widescreen wall slides. These are dated images. If the lineup changes, make fresh slides and replace the old ones in your playlist.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label htmlFor="led-schedule-week" className="block text-sm font-medium">Week to show</label>
            <select id="led-schedule-week" value={week} disabled={busy} onChange={(e) => changeWeek(e.target.value === "next" ? "next" : "this")}
              className="min-h-11 rounded-md border border-input bg-background px-3 text-sm">
              <option value="this">This week</option>
              <option value="next">Next week</option>
            </select>
          </div>
          <Button type="button" variant="outline" disabled={busy} onClick={loadPreview}>
            {busy && !saving ? "Preparing…" : preview ? "Refresh preview" : "Preview schedule"}
          </Button>
          <Button type="button" disabled={busy || !preview || imageState !== "loaded"} onClick={saveSlides}>
            {saving ? "Saving…" : "Add to wall slides"}
          </Button>
        </div>
        {preview && previewUrl && (
          <div className="max-w-3xl space-y-2">
            <p className="text-sm font-medium">
              {preview.rangeLabel} <span className="text-muted-foreground">· {preview.eventCount} {preview.eventCount === 1 ? "event" : "events"}</span>
            </p>
            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg border bg-[#101826] text-slate-100">
              {imageState === "loading" && <p className="p-4 text-sm" role="status">Drawing slide…</p>}
              {imageState === "error" && <p className="p-4 text-sm" role="alert">Preview unavailable. Refresh the preview to try again.</p>}
              {/* The staff-only PNG preview must bypass Next’s shared image optimizer. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={previewUrl} src={previewUrl} onLoad={() => setImageState("loaded")} onError={() => setImageState("error")}
                alt={`Event Schedule for ${preview.rangeLabel}, slide ${page} of ${preview.pageCount}`}
                className={imageState === "loaded" ? "h-full w-full object-contain" : "invisible absolute h-full w-full"} />
            </div>
            {preview.pageCount > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => step(-1)} disabled={page === 1 || busy}>Previous</Button>
                <span className="text-sm">Slide {page} of {preview.pageCount}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => step(1)} disabled={page === preview.pageCount || busy}>Next</Button>
              </div>
            )}
          </div>
        )}
        {message && <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{message.text}</p>}
      </div>
    </details>
  );
}
