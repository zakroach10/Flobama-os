"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createWeekSocialPostAction, prepareWeekSocialClosuresAction } from "@/actions/social";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  DEFAULT_WEEK_SOCIAL_CAPTION,
  defaultSelectedAccountIds,
  type SocialAccount,
} from "@/lib/ghl/social";
import { weekSocialExportPath, weekSocialFormat, weekSocialTemplate, type WeekSocialFormatId, type WeekSocialTemplateId } from "@/lib/screens/social";
import { SOCIAL_CLOSURE_MAX_LABEL, type SocialClosure, type SocialClosureDate } from "@/lib/screens/social-closures";
import { cn } from "@/lib/utils";

export function SocialComposeForm({
  accounts,
  formatId: initialFormatId,
  templateId: initialTemplateId,
  pageCountByFormat,
  canSend,
  weekStart,
  closureDates,
}: {
  accounts: SocialAccount[];
  formatId: WeekSocialFormatId;
  templateId: WeekSocialTemplateId;
  pageCountByFormat: Record<WeekSocialFormatId, number>;
  canSend: boolean;
  weekStart: string;
  closureDates: SocialClosureDate[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [preparing, startPrepare] = useTransition();
  const [closures, setClosures] = useState<SocialClosure[]>([]);
  const [prepared, setPrepared] = useState<{ fingerprint: string; token: string; pageCount: number } | null>(null);
  const [closureFeedback, setClosureFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const defaults = useMemo(() => defaultSelectedAccountIds(accounts), [accounts]);
  const [selected, setSelected] = useState<string[]>(defaults);
  const [summary, setSummary] = useState(DEFAULT_WEEK_SOCIAL_CAPTION);
  const format = weekSocialFormat(initialFormatId);
  const template = weekSocialTemplate(initialTemplateId);
  const formatId = format.id;
  const [status, setStatus] = useState<"draft" | "scheduled" | "published">("draft");
  const [scheduleLocal, setScheduleLocal] = useState("");
  const fingerprint = JSON.stringify(closures);
  const applied = prepared?.fingerprint === fingerprint ? prepared : null;
  const closureToken = applied?.token;
  const needsApply = closures.length > 0 && !applied;
  const pageCount = applied?.pageCount ?? Math.max(1, pageCountByFormat[formatId] ?? 1);

  const mediaPreviewUrls = useMemo(
    () =>
      Array.from({ length: pageCount }, (_, index) =>
        weekSocialExportPath({ formatId, templateId: template.id, page: index + 1, closureToken }),
      ),
    [closureToken, formatId, pageCount, template.id],
  );

  function toggleAccount(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function applyClosedDates() {
    setClosureFeedback(null);
    startPrepare(async () => {
      try {
        const result = await prepareWeekSocialClosuresAction({ weekStart, closures, formatId });
        if (!result.ok) { setClosureFeedback({ ok: false, message: result.message }); return; }
        setPrepared({ fingerprint, token: result.token, pageCount: result.pageCount });
        setClosureFeedback({ ok: true, message: "Closed dates added to this graphic." });
      } catch {
        setClosureFeedback({ ok: false, message: "Could not prepare the closure graphic. Try again." });
      }
    });
  }

  function toggleClosedDate(dateKey: string) {
    setClosureFeedback(null);
    setClosures((current) => current.some((item) => item.dateKey === dateKey)
      ? current.filter((item) => item.dateKey !== dateKey)
      : [...current, { dateKey, label: "" }].sort((a, b) => a.dateKey.localeCompare(b.dateKey)));
  }

  function submit() {
    if (!canSend || needsApply || preparing) return;
    startTransition(async () => {
      const scheduleDate =
        status === "scheduled" && scheduleLocal
          ? new Date(scheduleLocal).toISOString()
          : null;
      const result = await createWeekSocialPostAction({
        accountIds: selected,
        summary,
        status,
        scheduleDate,
        formatId,
        templateId: template.id,
        pageCount,
        closureToken,
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      if (result.id) router.push(`/social/posts/${result.id}`);
      else router.push("/social");
      router.refresh();
    });
  }

  const previewHref = weekSocialExportPath({ formatId, templateId: template.id, page: 1, closureToken });
  const submitLabel =
    status === "published" ? "Post now in GHL" : status === "scheduled" ? "Schedule in GHL" : "Save draft in GHL";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <div className="space-y-5">
        {canSend ? (
          <div className="space-y-2">
            <Label htmlFor="social-summary">Caption</Label>
            <Textarea id="social-summary" value={summary} onChange={(event) => setSummary(event.target.value)} rows={4} />
          </div>
        ) : null}

        <div className="space-y-2">
          <Label>Graphic</Label>
          <p className="text-sm">
            <span className="font-medium">{format.label}</span>
            <span className="text-muted-foreground"> · {template.label} · {format.hint}</span>
          </p>
          {pageCount > 1 ? (
            <p className="text-xs text-muted-foreground">
              This graphic has {pageCount} pages.{canSend ? " All pages will be attached." : ""}
            </p>
          ) : null}
        </div>

        <details className="rounded-xl border bg-card px-4 py-2">
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">
            Closed dates or holiday closures{closures.length > 0 ? ` (${closures.length})` : ""}
          </summary>
          <fieldset disabled={preparing || pending} className="space-y-3 pb-3">
            <p className="text-sm text-muted-foreground">
              Marks dates as closed on this graphic only. It won’t change your shows or venue hours.
              Any reason you enter will be visible on the graphic.
            </p>
            {closureDates.length === 0 ? <p className="text-sm text-muted-foreground">The show schedule is unavailable.</p> : (
              <ul className="space-y-1">
                {closureDates.map((day) => {
                  const closure = closures.find((item) => item.dateKey === day.dateKey);
                  return (
                    <li key={day.dateKey} className="rounded-lg border px-3 py-1">
                      <label className="flex min-h-10 items-center gap-2 text-sm">
                        <input type="checkbox" checked={Boolean(closure)} disabled={day.hasShows}
                          onChange={() => toggleClosedDate(day.dateKey)} />
                        <span>{day.label}</span>
                        {day.hasShows ? <span className="text-xs text-muted-foreground">Show scheduled</span> : null}
                      </label>
                      {closure ? (
                        <label className="mb-2 block text-xs font-medium">
                          Optional reason for {day.label}
                          <Input value={closure.label} maxLength={SOCIAL_CLOSURE_MAX_LABEL}
                            className="mt-1" placeholder="e.g. Christmas Day"
                            onChange={(event) => {
                              const label = event.target.value;
                              setClosureFeedback(null);
                              setClosures((current) => current.map((item) => item.dateKey === day.dateKey ? { ...item, label } : item));
                            }} />
                        </label>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <Button type="button" variant="outline" disabled={!needsApply || pending || preparing} onClick={applyClosedDates}>
              {preparing ? "Updating graphic…" : "Apply closed dates"}
            </Button>
            {closureFeedback ? (
              <p className={cn("text-sm", !closureFeedback.ok && "text-destructive")}
                role={closureFeedback.ok ? "status" : "alert"}>{closureFeedback.message}</p>
            ) : null}
          </fieldset>
        </details>

        {canSend ? <>
        <div className="space-y-2">
          <Label>Accounts</Label>
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Flobama Downtown / Instagram / Google accounts connected in GoHighLevel.
            </p>
          ) : (
            <ul className="space-y-2 rounded-xl border bg-card p-3">
              {accounts.map((account) => {
                const checked = selected.includes(account.id);
                return (
                  <li key={account.id}>
                    <label className="flex cursor-pointer items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        disabled={account.isExpired}
                        onChange={() => toggleAccount(account.id)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{account.name}</span>
                        <span className="mt-0.5 flex flex-wrap gap-1">
                          <Badge variant="secondary">{account.platform}</Badge>
                          {account.isExpired ? <Badge variant="destructive">Expired</Badge> : null}
                          {!account.imageCapable ? <Badge variant="outline">Manual pick</Badge> : null}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="social-status">When</Label>
            <select
              id="social-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as "draft" | "scheduled" | "published")}
              className="h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
            >
              <option value="published">Post now</option>
              <option value="scheduled">Schedule</option>
              <option value="draft">Draft</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="social-schedule">Schedule (local)</Label>
            <Input
              id="social-schedule"
              type="datetime-local"
              value={scheduleLocal}
              disabled={status !== "scheduled"}
              onChange={(event) => setScheduleLocal(event.target.value)}
            />
          </div>
        </div>

        </> : null}
        <div className="flex flex-wrap gap-2">
          {canSend ? (
            <Button type="button" disabled={pending || preparing || needsApply} onClick={submit}>
              {submitLabel}
            </Button>
          ) : null}
          {!needsApply ? <a className={cn(buttonVariants({ variant: "outline" }))} href={previewHref} download>
            {pageCount > 1 ? "Download page 1" : "Download PNG"}
          </a> : <p className="self-center text-sm text-muted-foreground">Apply closed dates to update the graphic.</p>}
        </div>
      </div>

      <aside className="space-y-3">
        <h2 className="text-sm font-medium">Graphic preview</h2>
        {needsApply ? <p className="text-sm text-muted-foreground">Apply closed dates to update the preview.</p> : (
          <ul className="space-y-3">
            {mediaPreviewUrls.map((url, index) => (
              <li key={url} className="overflow-hidden rounded-lg border bg-card">
                <a href={url} target="_blank" rel="noreferrer" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- Use the identical PNG attached in GoHighLevel. */}
                  <img src={url} alt={`Weekly lineup graphic, page ${index + 1} of ${pageCount}`}
                    width={format.width} height={format.height} loading={index > 0 ? "lazy" : "eager"}
                    className="h-auto w-full" />
                </a>
                {pageCount > 1 ? (
                  <a className="block px-3 py-2 text-sm font-medium underline" href={url} download>
                    Download page {index + 1}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canSend ? <p className="text-xs text-muted-foreground">
          Save a draft to review in HighLevel before it goes live.
        </p> : null}
      </aside>
    </div>
  );
}
