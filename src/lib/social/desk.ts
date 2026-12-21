import { DEFAULT_VENUE_TIMEZONE } from "@/lib/constants";

export const SOCIAL_POST_FILTERS = [
  ["all", "All posts"],
  ["scheduled", "Scheduled"],
  ["draft", "Drafts"],
  ["published", "Published"],
  ["failed", "Needs attention"],
] as const;

export type SocialPostFilter = (typeof SOCIAL_POST_FILTERS)[number][0];

const statuses = {
  draft: "Draft",
  scheduled: "Scheduled",
  published: "Published",
  failed: "Failed",
  in_review: "In review",
  in_progress: "In progress",
  pending: "Pending",
  deleted: "Deleted",
} as const;

function normalizedStatus(status: string) {
  return status.trim().toLowerCase();
}

export function socialPostStatusLabel(status: string) {
  const key = normalizedStatus(status);
  return Object.hasOwn(statuses, key) ? statuses[key as keyof typeof statuses] : "Status unknown";
}

export function matchesSocialPostFilter(status: string, filter: SocialPostFilter) {
  return filter === "all" || normalizedStatus(status) === filter;
}

const florenceDateTime = new Intl.DateTimeFormat("en-US", {
  timeZone: DEFAULT_VENUE_TIMEZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

export function formatSocialTime(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : florenceDateTime.format(date);
}

export function socialAccountPlatform(platform: string) {
  switch (platform.trim().toLowerCase()) {
    case "facebook": return "Facebook";
    case "instagram": return "Instagram";
    case "google": return "Google";
    case "linkedin": return "LinkedIn";
    case "pinterest": return "Pinterest";
    case "threads": return "Threads";
    case "bluesky": return "Bluesky";
    case "community": return "Community";
    case "youtube": return "YouTube";
    case "tiktok": return "TikTok";
    case "twitter":
    case "x": return "X";
    default: return "Social account";
  }
}

export function socialAttachmentHref(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
