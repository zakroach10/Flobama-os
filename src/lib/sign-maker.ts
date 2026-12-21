import { isAudienceOnlyShell, isServerStationShell, isWallOpsShell } from "@/lib/auth/menus";
import type { StaffContext } from "@/lib/auth/staff";

export const SIGN_MAKER = { id: "signMaker", label: "Sign Maker", href: "/venue/sign-maker" } as const;
export const SIGN_PAGE = { width: 612, height: 792 } as const;
export const SIGN_MESSAGE = { x: 36, y: 152, width: 540, height: 596 } as const;
export const SIGN_LIMIT = 500;
export const SIGN_MIN_SIZE = 20;
export const SIGN_MAX_SIZE = 180;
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
type SignLayout = { size: number; lines: string[]; lineHeight: number; fits: boolean };
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

function wrapSign(text: string, size: number, measure: Measure, breakLongWords: boolean) {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, size) <= SIGN_MESSAGE.width - 4) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      // Keep unbroken text inside the printable region; graphemes stay intact.
      if (measure(word, size) > SIGN_MESSAGE.width - 4) {
        if (!breakLongWords) return null;
        line = "";
        const parts = graphemes
          ? Array.from(graphemes.segment(word), (item) => item.segment)
          : Array.from(word);
        for (const part of parts) {
          if (line && measure(line + part, size) > SIGN_MESSAGE.width - 4) {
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

export function layoutSign(text: string, measure: Measure): SignLayout {
  const content = text.trim();
  const result: SignLayout = { size: SIGN_MAX_SIZE, lines: [], lineHeight: SIGN_MAX_SIZE * 1.18, fits: !content };
  if (!content) return result;
  // Prefer a whole word at a slightly smaller size (e.g. CLOSED) over a
  // larger sign with split letters. Hard-wrap only if even the smallest
  // readable type won't fit the longest individual word.
  for (const breakLongWords of [false, true]) {
    for (let size: number = SIGN_MAX_SIZE; size >= SIGN_MIN_SIZE; size--) {
      const lines = wrapSign(content, size, measure, breakLongWords);
      if (!lines) continue;
      const lineHeight = size * 1.18;
      const fits = lineHeight * lines.length <= SIGN_MESSAGE.height - 12;
      if (fits || (breakLongWords && size === SIGN_MIN_SIZE)) return { size, lines, lineHeight, fits };
      if (size === SIGN_MIN_SIZE) return { size, lines, lineHeight, fits };
    }
  }
  return result;
}
