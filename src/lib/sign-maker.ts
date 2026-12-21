import { isAudienceOnlyShell, isServerStationShell, isWallOpsShell } from "@/lib/auth/menus";
import type { StaffContext } from "@/lib/auth/staff";

export const SIGN_MAKER = { id: "signMaker", label: "Sign Maker", href: "/venue/sign-maker" } as const;
export const SIGN_PAGE = { width: 612, height: 792 } as const;
export const SIGN_LOGO_TOP = 28;
export const SIGN_SIDE_MARGINS = { narrow: 18, standard: 27, wide: 36 } as const;
export const SIGN_LINE_SPACING = { tight: 1.07, normal: 1.17, loose: 1.30 } as const;
export type SignSideMargin = keyof typeof SIGN_SIDE_MARGINS;
export type SignLineSpacing = keyof typeof SIGN_LINE_SPACING;

export function signMessageBounds(margin: SignSideMargin = "narrow") {
  const x = SIGN_SIDE_MARGINS[margin];
  return { x, y: 126, width: SIGN_PAGE.width - 2 * x, height: SIGN_PAGE.height - 126 - 24 };
}
export const SIGN_MESSAGE = signMessageBounds();
export const SIGN_LIMIT = 500;
export const SIGN_MIN_SIZE = 20;
export const SIGN_MAX_SIZE = 240;
export const SIGN_FONTS = {
  sans: "Arial, Helvetica, sans-serif",
  serif: "Georgia, Times New Roman, serif",
} as const;

export function canUseSignMaker(context: StaffContext) {
  return context.status === "ok" && context.role !== "server" && context.role !== "interactor" &&
    context.menus.length > 0 && !isWallOpsShell(context.menus) &&
    !isServerStationShell(context.menus) && !isAudienceOnlyShell(context.menus);
}

type Measure = (line: string, size: number) => number;
type SignLayout = {
  size: number;
  lines: string[];
  lineHeight: number;
  fits: boolean;
  bounds: ReturnType<typeof signMessageBounds>;
};
type SignOptions = { maximumSize?: number; margin?: SignSideMargin; spacing?: SignLineSpacing };
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

function wrapSign(text: string, size: number, measure: Measure, width: number, breakLongWords: boolean) {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, size) <= width - 4) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      // Keep unbroken text inside the printable region; graphemes stay intact.
      if (measure(word, size) > width - 4) {
        if (!breakLongWords) return null;
        line = "";
        const parts = graphemes
          ? Array.from(graphemes.segment(word), (item) => item.segment)
          : Array.from(word);
        for (const part of parts) {
          if (line && measure(line + part, size) > width - 4) {
            lines.push(line);
            line = "";
          }
          line += part;
        }
      }
    }
    lines.push(line);
  }
  return lines;
}

export function layoutSign(text: string, measure: Measure, options: SignOptions = {}): SignLayout {
  const content = text.trim();
  const bounds = signMessageBounds(options.margin);
  const spacing = SIGN_LINE_SPACING[options.spacing ?? "normal"];
  const maxSize = typeof options.maximumSize === "number" && Number.isFinite(options.maximumSize)
    ? Math.max(SIGN_MIN_SIZE, Math.min(SIGN_MAX_SIZE, Math.round(options.maximumSize)))
    : SIGN_MAX_SIZE;
  const result: SignLayout = { size: maxSize, lines: [], lineHeight: maxSize * spacing, fits: !content, bounds };
  if (!content) return result;
  // Prefer a whole word at a slightly smaller size (e.g. CLOSED) over a
  // larger sign with split letters. Hard-wrap only if even the smallest
  // readable type won't fit the longest individual word.
  for (const breakLongWords of [false, true]) {
    for (let size = maxSize; size >= SIGN_MIN_SIZE; size--) {
      const lines = wrapSign(content, size, measure, bounds.width, breakLongWords);
      if (!lines) continue;
      const lineHeight = size * spacing;
      const fits = lineHeight * lines.length <= bounds.height - 12 &&
        lines.every((line) => measure(line, size) <= bounds.width);
      if (fits || (breakLongWords && size === SIGN_MIN_SIZE)) return { size, lines, lineHeight, fits, bounds };
      if (size === SIGN_MIN_SIZE) return { size, lines, lineHeight, fits, bounds };
    }
  }
  return result;
}
