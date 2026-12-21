import Link from "next/link";
import { CalendarDaysIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/states";
import { SocialPostList } from "@/components/social/social-post-list";
import type { SocialDeskHome as SocialDeskData } from "@/lib/ghl/social";
import { socialAccountPlatform } from "@/lib/social/desk";

const settingsHref = "/settings?section=integrations";

export function SocialDeskHome({ desk }: { desk: SocialDeskData }) {
  const { accounts, posts, accountsUnavailable, postsUnavailable } = desk.configured
    ? desk
    : { accounts: [], posts: [], accountsUnavailable: false, postsUnavailable: false };
  const readyCount = accounts.filter((account) => account.imageCapable && !account.isExpired).length;
  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));

  return (
    <div className="space-y-6">
      <section aria-labelledby="weekly-social-title" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <CalendarDaysIcon className="size-5 text-primary" aria-hidden="true" />
            <h2 className="text-lg font-semibold" id="weekly-social-title">Share the weekly lineup</h2>
          </div>
          <p className="text-sm text-muted-foreground">Make a show graphic, review the caption, and choose when it goes out.</p>
        </div>
        <Link href="/social/compose" className={buttonVariants()}>Compose graphic</Link>
      </section>

      <section aria-labelledby="social-posts-title" className="space-y-3">
        <div>
          <h2 id="social-posts-title" className="text-lg font-semibold">Posts</h2>
          <p className="text-sm text-muted-foreground">Shows up to 25 posts from HighLevel.</p>
        </div>
        {!desk.configured ? (
          <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
            You can make and download graphics now. Connect HighLevel to see posts or schedule them here.
          </p>
        ) : accountsUnavailable || postsUnavailable ? (
          <ErrorState title="Posts couldn’t load" description="Refresh to try again. If it still doesn’t work, ask an admin to check the HighLevel connection." />
        ) : accounts.length === 0 ? (
          <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">Connect a FloBama social account in HighLevel to see its posts here.</p>
        ) : posts.length === 0 ? (
          <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No posts to show yet. Start with a weekly lineup graphic.</p>
        ) : (
          <SocialPostList posts={posts.map(({ id, summary, status, scheduleDate, updatedAt, createdAt, accountIds }) => ({
            id, summary, status, scheduleDate, updatedAt, createdAt,
            targets: accountIds.map((accountId) => accountNames.get(accountId) ?? "Other account"),
          }))} />
        )}
      </section>

      <section aria-labelledby="social-accounts-title" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="social-accounts-title" className="text-lg font-semibold">Social accounts</h2>
            <p className="text-sm text-muted-foreground">
              {!desk.configured ? "HighLevel is not connected."
                : accountsUnavailable ? "Account status is unavailable."
                : accounts.length ? `${readyCount} of ${accounts.length} ${accounts.length === 1 ? "account" : "accounts"} ready for photo posts.`
                  : "No FloBama accounts are linked in HighLevel."}
            </p>
          </div>
          <Link href={settingsHref} className={buttonVariants({ variant: "outline" })}>Connected apps</Link>
        </div>
        {accounts.length > 0 ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm">
                <p className="min-w-0 break-words font-medium">{account.name}</p>
                <Badge variant="outline">{socialAccountPlatform(account.platform)}</Badge>
                {account.isExpired ? <Badge variant="destructive">Reconnect needed</Badge>
                  : account.imageCapable ? <Badge variant="secondary">Ready</Badge>
                    : <Badge variant="outline">Not selected for photos</Badge>}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
