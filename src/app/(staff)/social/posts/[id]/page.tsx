import Link from "next/link";
import { notFound } from "next/navigation";
import { isGhlConfigured } from "@/lib/env";
import {
  getSocialPost,
  getSocialStatistics,
  listSocialAccounts,
  listSocialComments,
} from "@/lib/ghl/social";
import { EmptyState, ErrorState } from "@/components/states";
import { SocialPostDetail } from "@/components/social/social-post-detail";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function SocialPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id?.trim()) notFound();

  if (!isGhlConfigured()) {
    return (
      <EmptyState
        title="HighLevel is not connected"
        description="Ask a FloBama OS admin to connect HighLevel to manage posts."
        actionHref="/settings?section=integrations"
        actionLabel="Open Connected apps"
      />
    );
  }

  let post = null as Awaited<ReturnType<typeof getSocialPost>>;
  let loadError = false;
  try {
    post = await getSocialPost(id);
  } catch {
    loadError = true;
  }

  if (loadError) {
    return <ErrorState title="Post couldn’t load" description="Refresh to try again. If it still doesn’t work, ask an admin to check the HighLevel connection." />;
  }
  if (!post) notFound();

  const accounts = await listSocialAccounts().catch(() => []);
  const postAccounts = post.accountIds;
  const matched = accounts.filter((account) => postAccounts.includes(account.id));
  const profileIds = matched.map((account) => account.profileId).filter((value): value is string => Boolean(value));
  const platforms = [...new Set(matched.map((account) => account.platform).filter(Boolean))];

  // These are independent reads; one slow request should not delay starting the other.
  const primaryPlatform = platforms[0];
  const [statistics, comments] = await Promise.all([
    profileIds.length > 0 ? getSocialStatistics({ profileIds, platforms }) : null,
    primaryPlatform && profileIds.length > 0
      ? listSocialComments({ platform: primaryPlatform, originIds: profileIds, parentId: post.id })
      : null,
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Post details</h2>
        <Link href="/social" className={cn(buttonVariants({ variant: "outline" }))}>
          Back to Social
        </Link>
      </div>
      <SocialPostDetail post={{ id: post.id, status: post.status, summary: post.summary, accountIds: post.accountIds,
        scheduleDate: post.scheduleDate, createdAt: post.createdAt, updatedAt: post.updatedAt, media: post.media }} accounts={accounts} statistics={statistics} comments={comments} />
    </div>
  );
}
