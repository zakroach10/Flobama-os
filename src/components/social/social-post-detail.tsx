"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { deleteSocialPostAction, updateSocialPostAction } from "@/actions/social";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import type { SocialAccount, SocialPost } from "@/lib/ghl/social";
import { formatSocialTime, matchesSocialPostFilter, socialAttachmentHref, socialPostStatusLabel } from "@/lib/social/desk";

export function SocialPostDetail({
  post,
  accounts,
  statistics,
  comments,
}: {
  post: Pick<SocialPost, "id" | "status" | "summary" | "accountIds" | "scheduleDate" | "createdAt" | "updatedAt" | "media">;
  accounts: SocialAccount[];
  statistics: unknown | null;
  comments: unknown | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState(post.summary);

  const accountNames = post.accountIds
    .map((id) => accounts.find((account) => account.id === id)?.name ?? "Other account")
    .join(", ");
  const updated = formatSocialTime(post.updatedAt) ?? formatSocialTime(post.createdAt);
  const scheduled = matchesSocialPostFilter(post.status, "scheduled") ? formatSocialTime(post.scheduleDate) : null;

  function saveSummary() {
    startTransition(async () => {
      const result = await updateSocialPostAction(post.id, { summary });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function remove() {
    if (!window.confirm("Delete this post from HighLevel?")) return;
    startTransition(async () => {
      const result = await deleteSocialPostAction(post.id);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.push("/social");
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={matchesSocialPostFilter(post.status, "failed") ? "destructive" : "secondary"}>
          {socialPostStatusLabel(post.status)}
        </Badge>
        {scheduled ? <span className="text-sm font-medium">Scheduled for {scheduled}</span>
          : updated ? <span className="text-sm text-muted-foreground">Updated {updated}</span> : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <div className="space-y-2">
            <Label htmlFor="post-summary">Caption</Label>
            <Textarea id="post-summary" disabled={pending} value={summary} onChange={(event) => setSummary(event.target.value)} rows={5} />
          </div>
          <Button type="button" disabled={pending || summary === post.summary} onClick={saveSummary}>
            Save caption
          </Button>
        </section>

        <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4 text-sm">
          <div className="space-y-1">
            <h3 className="font-semibold">Social accounts</h3>
            <p className="break-words text-muted-foreground">{accountNames || "No accounts selected."}</p>
          </div>

          <div className="space-y-1">
            <h3 className="font-semibold">Attachments</h3>
            {post.media.length === 0 ? <p className="text-muted-foreground">No attachments.</p> : (
              <ul className="space-y-1">
                {post.media.map((item, index) => {
                  const filename = item.type.startsWith("image") ? "image" : "attachment";
                  const href = socialAttachmentHref(item.url);
                  return (
                    <li key={`${index}-${item.url}`}>
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2">
                          Open {filename} {index + 1}<span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      ) : (
                        <p className="text-muted-foreground">Attachment {index + 1} unavailable.</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>

      <details className="space-y-3 rounded-xl border bg-card p-4">
        <summary className="cursor-pointer font-semibold">Analytics and comments</summary>
        <div className="space-y-3 text-sm">
          <h3 className="font-medium">Analytics</h3>
          {statistics ? (
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted/50 p-3 text-xs">{JSON.stringify(statistics, null, 2)}</pre>
          ) : <p className="text-muted-foreground">No analytics available from HighLevel.</p>}
          <h3 className="font-medium">Comments</h3>
          {comments ? (
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted/50 p-3 text-xs">{JSON.stringify(comments, null, 2)}</pre>
          ) : <p className="text-muted-foreground">No comments available from HighLevel for this post.</p>}
        </div>
      </details>

      <div className="flex justify-end">
        <Button type="button" variant="destructive" disabled={pending} onClick={remove}>
          Delete post
        </Button>
      </div>
    </div>
  );
}
