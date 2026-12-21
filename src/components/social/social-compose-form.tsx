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
import {
  WEEK_SOCIAL_FORMATS, WEEK_SOCIAL_HEADLINES, WEEK_SOCIAL_TEMPLATES,
  weekSocialExportPath, weekSocialFormat, weekSocialPages, weekSocialFormatOptionLabel, weekSocialHeadline, weekSocialTemplate,
  type WeekSocialFormatId, type WeekSocialHeadlineId, type WeekSocialTemplateId,
} from "@/lib/screens/social";
import { withSocialArtworkEntries, type SocialArtworkAddition, type SocialClosureDate, type SocialClosureSpec } from "@/lib/screens/social-closures";
import { SocialArtworkEntries, type SocialArtworkDraft } from "@/components/social/social-artwork-entries";
import { SocialLineupEditor } from "@/components/social/social-lineup-editor";
import { socialLineupForPage, type SocialLineupEdit } from "@/lib/screens/social-lineup";
import type { WeekSlideDay } from "@/lib/screens/week";
import { SocialAppearanceControls } from "@/components/social/social-appearance-controls";
import type { SocialAppearance } from "@/lib/screens/social-appearance";
import { cn } from "@/lib/utils";

export function SocialComposeForm({
  accounts,
  formatId: initialFormatId,
  templateId: initialTemplateId,
  headlineId: initialHeadlineId,
  appearance: initialAppearance,
  days,
  canSend,
  weekStart,
  closureDates,
}: {
  accounts: SocialAccount[];
  formatId: WeekSocialFormatId;
  templateId: WeekSocialTemplateId;
  headlineId: WeekSocialHeadlineId;
  appearance: SocialAppearance;
  days: WeekSlideDay[];
  canSend: boolean;
  weekStart: string;
  closureDates: SocialClosureDate[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [preparing, setPreparing] = useState(false);
  const [artwork, setArtwork] = useState<{ entries: SocialArtworkDraft[]; token: string | null; spec: SocialClosureSpec | null }>(
    { entries: [], token: null, spec: null },
  );
  const defaults = useMemo(() => defaultSelectedAccountIds(accounts), [accounts]);
  const [selected, setSelected] = useState<string[]>(defaults);
  const [summary, setSummary] = useState(DEFAULT_WEEK_SOCIAL_CAPTION);
  const [formatId, setFormatId] = useState(initialFormatId);
  const [templateId, setTemplateId] = useState(initialTemplateId);
  const [headlineId, setHeadlineId] = useState(initialHeadlineId);
  const [appearance, setAppearance] = useState(initialAppearance);
  const [lineupEdits, setLineupEdits] = useState<SocialLineupEdit[]>([]);
  const format = weekSocialFormat(formatId);
  const canSendFormat = canSend && formatId !== "story";
  const [status, setStatus] = useState<"draft" | "scheduled" | "published">("draft");
  const [scheduleLocal, setScheduleLocal] = useState("");
  const closureToken = artwork.token ?? undefined;
  const pages = useMemo(() => weekSocialPages(artwork.spec ? withSocialArtworkEntries(days, artwork.spec) : days, format, appearance.textSize),
    [appearance.textSize, artwork.spec, days, format]);
  const pageCount = pages.length;

  const mediaPreviewUrls = useMemo(
    () => pages.map((page, index) => weekSocialExportPath({
      formatId, templateId, headlineId, ...appearance, page: index + 1, closureToken,
      lineupEdits: socialLineupForPage(page, lineupEdits), lineupWeek: lineupEdits.length ? weekStart : undefined,
    })),
    [appearance, closureToken, formatId, headlineId, lineupEdits, pages, templateId, weekStart],
  );

  function toggleAccount(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function saveArtworkEntries(entries: SocialArtworkDraft[]) {
    if (!entries.length) {
      setArtwork({ entries: [], token: null, spec: null });
      return { ok: true };
    }
    setPreparing(true);
    try {
      const closures = entries.filter((item) => item.kind === "closed").map(({ dateKey, label }) => ({ dateKey, label }));
      const additions = entries.flatMap<SocialArtworkAddition>(({ kind, dateKey, label, time }) => kind === "closed"
        ? [] : [{ kind, dateKey, label, ...(time ? { time } : {}) }]);
      const result = await prepareWeekSocialClosuresAction({ weekStart, closures, additions, formatId });
      if (!result.ok) return result;
      setArtwork({ entries, token: result.token, spec: result.spec });
      return { ok: true };
    } catch {
      return { ok: false, message: "Could not update the graphic. Try again." };
    } finally {
      setPreparing(false);
    }
  }

  function submit() {
    if (!canSendFormat || preparing) return;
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
        templateId,
        headlineId,
        ...appearance,
        lineupEdits,
        lineupWeek: weekStart,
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

  const previewHref = mediaPreviewUrls[0];
  const submitLabel =
    status === "published" ? "Post now in GHL" : status === "scheduled" ? "Schedule in GHL" : "Save draft in GHL";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <div className="space-y-5">
        {canSendFormat ? (
          <div className="space-y-2">
            <Label htmlFor="social-summary">Caption</Label>
            <Textarea id="social-summary" value={summary} onChange={(event) => setSummary(event.target.value)} rows={4} />
          </div>
        ) : null}

        <fieldset disabled={preparing || pending} className="space-y-3 rounded-xl border bg-card px-4 py-3">
          <legend className="px-1 text-sm font-semibold">Graphic design</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-2 text-sm font-medium">
              Image format
              <select value={formatId} onChange={(event) => setFormatId(weekSocialFormat(event.target.value).id)}
                className="h-11 w-full rounded-lg border border-input bg-background px-3">
                {WEEK_SOCIAL_FORMATS.map((item) => <option key={item.id} value={item.id}>{weekSocialFormatOptionLabel(item)}</option>)}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Style
              <select value={templateId} onChange={(event) => setTemplateId(weekSocialTemplate(event.target.value).id)}
                className="h-11 w-full rounded-lg border border-input bg-background px-3">
                {WEEK_SOCIAL_TEMPLATES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium sm:col-span-2">
              Headline
              <select value={headlineId} onChange={(event) => setHeadlineId(weekSocialHeadline(event.target.value).id)}
                className="h-11 w-full rounded-lg border border-input bg-background px-3">
                {WEEK_SOCIAL_HEADLINES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
          </div>
          <SocialAppearanceControls initial={initialAppearance} onChange={setAppearance} />
          {formatId === "story" && canSend ? (
            <p className="text-xs text-muted-foreground">Story size is for download. Pick Portrait or Square to send a regular post to HighLevel.</p>
          ) : null}
          {pageCount > 1 ? (
            <p className="text-xs text-muted-foreground">
              This graphic has {pageCount} pages.{canSendFormat ? " All pages will be attached." : ""}
            </p>
          ) : null}
        </fieldset>

        <div id="edit-lineup">
          <SocialLineupEditor days={days} disabled={preparing || pending} onApply={setLineupEdits}>
            <SocialArtworkEntries dates={closureDates} entries={artwork.entries} onSave={saveArtworkEntries}
              disabled={preparing || pending} />
          </SocialLineupEditor>
        </div>

        {canSendFormat ? <>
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
          {canSendFormat ? (
            <Button type="button" disabled={pending || preparing} onClick={submit}>
              {submitLabel}
            </Button>
          ) : null}
          <a className={cn(buttonVariants({ variant: "outline" }))} href={previewHref} download>
            {pageCount > 1 ? "Download page 1" : "Download PNG"}
          </a>
        </div>
      </div>

      <aside className="space-y-3">
        <h2 className="text-sm font-medium">Graphic preview</h2>
        {preparing && <p className="text-xs text-muted-foreground" role="status">Updating graphic…</p>}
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
        {canSendFormat ? <p className="text-xs text-muted-foreground">
          Save a draft to review in HighLevel before it goes live.
        </p> : null}
      </aside>
    </div>
  );
}
