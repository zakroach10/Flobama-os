"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  formatSocialTime,
  matchesSocialPostFilter,
  SOCIAL_POST_FILTERS,
  socialPostStatusLabel,
  type SocialPostFilter,
} from "@/lib/social/desk";
import type { SocialPost } from "@/lib/ghl/social";

type ListPost = Pick<SocialPost, "id" | "summary" | "status" | "scheduleDate" | "updatedAt" | "createdAt"> & {
  targets: string[];
};

export function SocialPostList({ posts }: { posts: ListPost[] }) {
  const [filter, setFilter] = useState<SocialPostFilter>("all");
  const shown = posts.filter((post) => matchesSocialPostFilter(post.status, filter));

  return (
    <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter posts">
        {SOCIAL_POST_FILTERS.map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={filter === id}
            className={cn(buttonVariants({ variant: filter === id ? "secondary" : "ghost" }), "rounded-full")}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground" role="status">
        Showing {shown.length} of {posts.length} loaded {posts.length === 1 ? "post" : "posts"}.
      </p>
      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No loaded posts match this filter.</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {shown.map((post) => {
            const scheduled = matchesSocialPostFilter(post.status, "scheduled") ? formatSocialTime(post.scheduleDate) : null;
            const updated = formatSocialTime(post.updatedAt) ?? formatSocialTime(post.createdAt);
            return (
              <li key={post.id}>
                <Link
                  href={`/social/posts/${encodeURIComponent(post.id)}`}
                  prefetch={false}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-4 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={matchesSocialPostFilter(post.status, "failed") ? "destructive" : "secondary"}>{socialPostStatusLabel(post.status)}</Badge>
                      {scheduled ? <span className="text-xs font-medium">Scheduled for {scheduled}</span>
                        : updated ? <span className="text-xs text-muted-foreground">Updated {updated}</span> : null}
                    </div>
                    <p className="line-clamp-2 break-words font-medium">{post.summary || "No caption"}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {post.targets.length ? post.targets.join(" · ") : "No accounts selected"}
                    </p>
                  </div>
                  <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
