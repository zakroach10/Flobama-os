import { SOCIAL_IMAGE_TIME_ZONE } from "@/lib/events/facebook-copy";

export { SOCIAL_IMAGE_TIME_ZONE };

export const SOCIAL_IMAGE_SIZES = {
  square: { id: "square", label: "Square", width: 1080, height: 1080 },
  story: { id: "story", label: "Story", width: 1080, height: 1920 },
  /** Facebook's recommended event cover, about 1.91:1. */
  cover: { id: "cover", label: "Facebook Event cover", width: 1920, height: 1005 },
} as const;

export type SocialImageSizeId = keyof typeof SOCIAL_IMAGE_SIZES;

/**
 * Centered region that survives Facebook's event-cover crops.
 * Phones cut the left and right; desktop covers the lower edge with the event name.
 * The bottom inset is larger than the top inset for that overlay.
 */
export function facebookCoverSafeArea() {
  const { width, height } = SOCIAL_IMAGE_SIZES.cover;
  const insetX = 230;
  const insetTop = 100;
  const insetBottom = 180;
  return {
    insetX,
    insetTop,
    insetBottom,
    x: insetX,
    y: insetTop,
    width: width - insetX * 2,
    height: height - insetTop - insetBottom,
  };
}

export type SocialVisualizerChoice = {
  sceneId: string;
  artistId: string;
  isDefault: boolean;
  mediaKind: "image" | "video";
};

const MAX_FRAME_BYTES = 900_000;

export function isSocialImageSize(value: string | null | undefined): value is SocialImageSizeId {
  return value === "square" || value === "story" || value === "cover";
}

export function socialImageLayout(size: SocialImageSizeId) {
  const box = SOCIAL_IMAGE_SIZES[size];
  if (size === "cover") {
    const safe = facebookCoverSafeArea();
    const footer = 280;
    const bar = 8;
    return {
      ...box,
      footer,
      bar,
      heroHeight: safe.height - footer - bar,
      titleSize: 48,
      whenSize: 32,
      metaSize: 24,
      titleChars: 40,
      metaChars: 52,
      safe,
    };
  }
  const footer = size === "story" ? 520 : 400;
  const bar = 10;
  return {
    ...box,
    footer,
    bar,
    heroHeight: box.height - footer - bar,
    titleSize: size === "story" ? 64 : 56,
    whenSize: size === "story" ? 42 : 36,
    metaSize: size === "story" ? 30 : 26,
    titleChars: 26,
    metaChars: 40,
    safe: null,
  };
}

export function wrapSocialLines(value: string, maxChars: number, maxLines: number): string[] {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || maxChars < 2 || maxLines < 1) return [];
  const lines: string[] = [];
  let current = "";
  let index = 0;
  while (index < words.length && lines.length < maxLines) {
    const word = words[index]!;
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
      index += 1;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
      continue;
    }
    const room = lines.length === maxLines - 1 ? maxChars - 1 : maxChars;
    lines.push(`${word.slice(0, Math.max(1, room))}…`);
    index += 1;
    current = "";
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (index < words.length && lines.length > 0) {
    const last = lines[lines.length - 1]!;
    const trimmed = last.replace(/…$/, "");
    lines[lines.length - 1] = `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`;
  }
  return lines;
}

export function socialImageFileName(title: string, size: SocialImageSizeId) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `flobama-${slug || "event"}-${size}.png`;
}

/** Headliner's default visualizer. An image wins only when the default flag ties. */
export function pickSocialVisualizer<T extends SocialVisualizerChoice>(artistIds: string[], scenes: T[]): T | null {
  const order = new Map(artistIds.map((id, index) => [id, index]));
  const ranked = [...scenes].sort((a, b) => {
    const artistOrder = (order.get(a.artistId) ?? 999) - (order.get(b.artistId) ?? 999);
    if (artistOrder !== 0) return artistOrder;
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.mediaKind !== b.mediaKind) return a.mediaKind === "image" ? -1 : 1;
    return a.sceneId.localeCompare(b.sceneId);
  });
  return ranked[0] ?? null;
}

export function isSupabaseStorageUrl(url: string, supabaseUrl: string): boolean {
  try {
    const parsed = new URL(url);
    const base = new URL(supabaseUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.origin !== base.origin) return false;
    return parsed.pathname.includes("/storage/v1/object/public/");
  } catch {
    return false;
  }
}

export function decodeFrameJpeg(value: string | null | undefined): Buffer | null {
  if (!value) return null;
  const trimmed = value.trim();
  const base64 = trimmed.startsWith("data:") ? trimmed.slice(trimmed.indexOf(",") + 1) : trimmed;
  const compact = base64.replace(/\s/g, "");
  if (!compact || !/^[A-Za-z0-9+/=]+$/.test(compact)) return null;
  const bytes = Buffer.from(compact, "base64");
  if (bytes.length < 32 || bytes.length > MAX_FRAME_BYTES) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  return bytes;
}

export function sniffImageMime(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}
