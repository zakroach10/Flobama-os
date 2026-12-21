"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { PrinterIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FLOBAMA_LOGO_SRC } from "@/lib/brand";
import {
  layoutSign, SIGN_FONTS, SIGN_LIMIT, SIGN_LINE_SPACING, SIGN_LOGO_TOP,
  SIGN_MAX_SIZE, SIGN_MIN_SIZE, SIGN_PAGE, SIGN_SIDE_MARGINS,
  type SignLineSpacing, type SignSideMargin,
} from "@/lib/sign-maker";

type Align = "start" | "middle" | "end";

const subscribe = () => () => {};
const ready = () => true;
const notReady = () => false;
const selectClass = "min-h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-base sm:text-sm";
const PRINT_STYLE = `
@page { size: letter portrait; margin: 0; }
@media screen { body > [data-flobama-print-sign] { display: none !important; } }
@media print {
  html, body { width: 8.5in !important; height: 11in !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: white !important; overflow: visible !important; }
  body:has(> [data-flobama-print-sign]) > :not([data-flobama-print-sign]) { display: none !important; }
  body > [data-flobama-print-sign] { display: block !important; width: 8.5in; height: 11in; margin: 0; overflow: hidden; }
  [data-flobama-print-sign] svg { display: block; width: 100%; height: 100%; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}
`;

function SignArtwork({ layout, family, bold, align, showPlaceholder = false }: {
  layout: ReturnType<typeof layoutSign>;
  family: string;
  bold: boolean;
  align: Align;
  showPlaceholder?: boolean;
}) {
  const width = SIGN_PAGE.width;
  const logoWidth = 248;
  const { x: inset, y, height } = layout.bounds;
  const x = align === "start" ? inset : align === "end" ? width - inset : width / 2;
  const firstY = y + height / 2 - (layout.lines.length - 1) * layout.lineHeight / 2;
  return (
    <svg role="img" aria-label="FloBama sign artwork" viewBox={`0 0 ${width} ${SIGN_PAGE.height}`} className="block h-auto w-full bg-white">
      <rect width={width} height={SIGN_PAGE.height} fill="white" />
      <image href={FLOBAMA_LOGO_SRC} x={(width - logoWidth) / 2} y={SIGN_LOGO_TOP}
        width={logoWidth} height={logoWidth * 488 / 1500} />
      {showPlaceholder && !layout.lines.length ? (
        <text x={width / 2} y={y + height / 2} fill="#667085" textAnchor="middle"
          fontSize={22} fontFamily="Arial, sans-serif">Your message goes here</text>
      ) : null}
      {layout.fits && layout.lines.map((line, index) => (
        <text key={index} x={x} y={firstY + index * layout.lineHeight} fill="#121212" textAnchor={align}
          dominantBaseline="central" fontFamily={family} fontSize={layout.size} fontWeight={bold ? 700 : 400}>{line}</text>
      ))}
    </svg>
  );
}

export function SignMaker() {
  const hydrated = useSyncExternalStore(subscribe, ready, notReady);
  const [message, setMessage] = useState("");
  const [font, setFont] = useState<keyof typeof SIGN_FONTS>("sans");
  const [bold, setBold] = useState(true);
  const [allCaps, setAllCaps] = useState(false);
  const [align, setAlign] = useState<Align>("middle");
  const [fitMode, setFitMode] = useState<"auto" | "custom">("auto");
  const [requestedSize, setRequestedSize] = useState(120);
  const [margin, setMargin] = useState<SignSideMargin>("narrow");
  const [spacing, setSpacing] = useState<SignLineSpacing>("normal");
  const [logo, setLogo] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    // The server-rendered SVG may finish loading before React hydrates.
    // Track a separate, cached read so Print does not depend on that event.
    const image = new Image();
    image.onload = () => setLogo("ready");
    image.onerror = () => setLogo("error");
    image.src = FLOBAMA_LOGO_SRC;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, []);
  const family = SIGN_FONTS[font];
  const layout = useMemo(() => {
    const context = hydrated ? document.createElement("canvas").getContext("2d") : null;
    return layoutSign(allCaps ? message.toUpperCase() : message, (line, point) => {
      if (!context) return line.length * point * 0.6;
      const fontSpec = `${bold ? 700 : 400} ${point}px ${family}`;
      if (context.font !== fontSpec) context.font = fontSpec;
      const metrics = context.measureText(line);
      return Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight || 0);
    }, { maximumSize: fitMode === "custom" ? requestedSize : undefined, margin, spacing });
  }, [hydrated, message, allCaps, bold, family, fitMode, requestedSize, margin, spacing]);

  const canPrint = hydrated && logo === "ready" && layout.lines.length > 0 && layout.fits;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.2fr)]">
      <section aria-label="Sign settings" className="min-w-0 space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
        <label className="block space-y-2 text-sm font-medium">
          <span>Message</span>
          <Textarea placeholder="e.g. Please use the side entrance" value={message} maxLength={SIGN_LIMIT}
            onChange={(event) => setMessage(event.target.value)} rows={5} className="max-h-56 resize-y" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm font-medium">
            Type style
            <select className={selectClass} value={font}
              onChange={(event) => setFont(event.target.value === "serif" ? "serif" : "sans")}>
              <option value="sans">Clean</option><option value="serif">Classic</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Alignment
            <select className={selectClass} value={align}
              onChange={(event) => setAlign(event.target.value as Align)}>
              <option value="middle">Center</option><option value="start">Left</option><option value="end">Right</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Side margins
            <select className={selectClass} value={margin}
              onChange={(event) => {
                const next = event.target.value;
                if (Object.hasOwn(SIGN_SIDE_MARGINS, next)) setMargin(next as SignSideMargin);
              }}>
              <option value="narrow">Narrow · ¼ in</option>
              <option value="standard">Standard · ⅜ in</option>
              <option value="wide">Wide · ½ in</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Line spacing
            <select className={selectClass} value={spacing}
              onChange={(event) => {
                const next = event.target.value;
                if (Object.hasOwn(SIGN_LINE_SPACING, next)) setSpacing(next as SignLineSpacing);
              }}>
              <option value="tight">Tight</option>
              <option value="normal">Normal</option>
              <option value="loose">Loose</option>
            </select>
          </label>
        </div>
        <fieldset className="space-y-2 rounded-lg border px-3 py-2.5">
          <legend className="px-1 text-sm font-medium">Text size</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <label className="inline-flex min-h-11 items-center gap-2">
              <input type="radio" name="sign-fit-mode" checked={fitMode === "auto"} onChange={() => setFitMode("auto")} /> Auto fit
            </label>
            <label className="inline-flex min-h-11 items-center gap-2">
              <input type="radio" name="sign-fit-mode" checked={fitMode === "custom"}
                onChange={() => { if (layout.lines.length && layout.fits) setRequestedSize(layout.size); setFitMode("custom"); }} /> Set size
            </label>
          </div>
          {fitMode === "custom" && (
            <label className="block space-y-1 text-sm font-medium">
              <span className="flex justify-between gap-2">
                <span>Requested size</span><span aria-hidden="true">{requestedSize} pt</span>
              </span>
              <input className="block min-h-10 w-full accent-primary" type="range" min={SIGN_MIN_SIZE} max={SIGN_MAX_SIZE}
                step={1} value={requestedSize} aria-valuetext={`${requestedSize} points`} onChange={(event) => setRequestedSize(Number(event.target.value))} />
            </label>
          )}
          {hydrated && layout.fits && layout.lines.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {fitMode === "custom" && layout.size < requestedSize
                ? `Reduced to ${layout.size} pt to fit one page.`
                : `Prints at ${layout.size} pt.`}
            </p>
          )}
        </fieldset>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={bold} onChange={(event) => setBold(event.target.checked)} /> Bold</label>
          <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={allCaps} onChange={(event) => setAllCaps(event.target.checked)} /> All caps</label>
        </div>
        {logo === "error" && <p role="alert" className="text-sm text-destructive">The FloBama logo didn’t load. Refresh the page before printing.</p>}
        {!layout.fits ? <p role="alert" className="text-sm text-destructive">That message won’t fit on one page. Shorten it or remove a few line breaks.</p> : null}
        <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={!canPrint} onClick={() => window.print()}>
          <PrinterIcon aria-hidden /> Print sign
        </Button>
        <p className="text-xs text-muted-foreground">Prints on one US Letter page. Choose Save as PDF in your print dialog to keep a copy.</p>
      </section>
      <section aria-label="Print preview" className="min-w-0 space-y-2">
        <h2 className="text-sm font-semibold">Print preview</h2>
        <div className="mx-auto max-w-[33rem] overflow-hidden rounded-lg border bg-white shadow-sm">
          <SignArtwork layout={layout} family={family} bold={bold} align={align} showPlaceholder />
        </div>
      </section>
      {canPrint && createPortal(
        <div data-flobama-print-sign style={{ display: "none" }}>
          <style>{PRINT_STYLE}</style>
          <SignArtwork layout={layout} family={family} bold={bold} align={align} />
        </div>,
        document.body,
      )}
    </div>
  );
}
