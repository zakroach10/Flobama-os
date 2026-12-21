export const SOCIAL_TEXT_SIZES = [
  { id: "small", label: "Smaller", scale: 0.85 },
  { id: "standard", label: "Standard", scale: 1 },
  { id: "large", label: "Larger", scale: 1.2 },
] as const;

export type SocialTextSize = (typeof SOCIAL_TEXT_SIZES)[number]["id"];
export const SOCIAL_COLOR_KEYS = ["background", "accent", "ink"] as const;
export type SocialColorKey = (typeof SOCIAL_COLOR_KEYS)[number];
export type SocialColors = Partial<Record<SocialColorKey, string>>;
type QueryInput = { get: (key: string) => string | null };
export type SocialAppearance = { textSize: SocialTextSize; colors: SocialColors; copy: SocialCopy };

export function socialTextSize(value: unknown) {
  return SOCIAL_TEXT_SIZES.find((size) => size.id === value) ?? SOCIAL_TEXT_SIZES[1];
}

export function socialColor(value: unknown) {
  return typeof value === "string" && /^#?[0-9a-f]{6}$/i.test(value)
    ? `#${value.replace(/^#/, "").toLowerCase()}` : undefined;
}

export function socialColors(value: unknown): SocialColors {
  if (!value || typeof value !== "object") return {};
  const input = value as Record<string, unknown>;
  return Object.fromEntries(SOCIAL_COLOR_KEYS.flatMap((key) => {
    const color = socialColor(input[key]);
    return color ? [[key, color]] : [];
  }));
}

export function readSocialAppearance(query: QueryInput): SocialAppearance {
  return {
    textSize: socialTextSize(query.get("textSize")).id,
    colors: socialColors(Object.fromEntries(SOCIAL_COLOR_KEYS.map((key) => [key, query.get(key)]))),
    copy: cleanSocialCopy({ headlineText: query.get("headlineText"), footerText: query.get("footerText") }),
  };
}

export function appendSocialAppearance(params: URLSearchParams, appearance: {
  textSize?: string | null; colors?: SocialColors; copy?: SocialCopy;
}) {
  const size = socialTextSize(appearance.textSize);
  if (size.id !== "standard") params.set("textSize", size.id);
  const colors = socialColors(appearance.colors);
  for (const key of SOCIAL_COLOR_KEYS) {
    if (colors[key]) params.set(key, colors[key].slice(1));
  }
  for (const [key, value] of Object.entries(cleanSocialCopy(appearance.copy))) params.set(key, value);
}

export function socialReadableInk(hex: string) {
  const srgb = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = srgb[0] * 0.2126 + srgb[1] * 0.7152 + srgb[2] * 0.0722;
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

export const SOCIAL_PALETTES = [
  { id: "flo", label: "FloBama Blue & Orange", colors: { background: "#f6ebd8", accent: "#e65b27", ink: "#122d56" } },
  { id: "midnight", label: "Midnight & Gold", colors: { background: "#121a2e", accent: "#eab852", ink: "#fff4d7" } },
  { id: "evergreen", label: "Evergreen & Cream", colors: { background: "#19392f", accent: "#a2c67b", ink: "#fff5dc" } },
  { id: "ruby", label: "Ruby & Blush", colors: { background: "#f9e8e4", accent: "#9c2249", ink: "#492135" } },
] as const satisfies readonly { id: string; label: string; colors: SocialColors }[];

export const SOCIAL_COPY_LIMITS = { headlineText: 46, footerText: 74 } as const;
export type SocialCopy = Partial<Record<keyof typeof SOCIAL_COPY_LIMITS, string>>;

export function cleanSocialCopy(value: unknown): SocialCopy {
  if (!value || typeof value !== "object") return {};
  const input = value as Record<string, unknown>;
  return Object.fromEntries(Object.entries(SOCIAL_COPY_LIMITS).flatMap(([key, limit]) => {
    const raw = input[key];
    if (typeof raw !== "string") return [];
    const text = Array.from(raw.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).slice(0, limit).join("");
    return text ? [[key, text]] : [];
  }));
}
