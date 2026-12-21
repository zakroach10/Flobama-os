import {
  SOCIAL_POSTER,
  SOCIAL_TEMPLATE_LOGO,
  SOCIAL_TICKET_THEME,
  socialPosterColumns,
  socialPosterRows,
  socialPosterScale,
  socialPosterStackTheme,
  type SocialPosterRow,
  type SocialStackTheme,
} from "@/lib/screens/social-poster";
import { DEFAULT_WEEK_SOCIAL_HEADLINE, weekSocialHeadline, weekSocialTemplate, type WeekSocialFormat } from "@/lib/screens/social";
import { socialReadableInk, socialTextSize, type SocialAppearance, type SocialColors } from "@/lib/screens/social-appearance";
import type { WeekSlideDay } from "@/lib/screens/week";

function Text({
  children,
  style,
}: {
  children: string;
  style?: React.CSSProperties;
}) {
  return <div style={{ display: "flex", ...style }}>{children}</div>;
}

// Keep key text comfortably away from a phone's Story overlays, and shrink
// typography on the busier pages instead of clipping the last performance.
function posterMetrics(format: WeekSocialFormat, template: string, rows: number) {
  const storyInset = format.id === "story" ? 150 : 0;
  const headerHeight = template === "paper" ? socialPosterScale(format.id).header
    : format.id === "ig-square" ? 310 : format.id === "story" ? 430 : 360;
  const available = format.height - storyInset * 2 - headerHeight - 66;
  const initialGap = template === "paper" ? 18 : 14;
  const gap = Math.min(initialGap, rows > 6 ? 12 : 18);
  const rowHeight = Math.floor((available - Math.max(0, rows - 1) * gap) / Math.max(1, rows));
  return { storyInset, headerHeight, gap, rowHeight };
}

function fitName(row: SocialPosterRow, target: number) {
  // Roboto’s W/M glyphs take nearly a full em; most letters are narrower.
  const ems = Array.from(row.name).reduce((width, character) => width +
    ("MW@%#".includes(character) ? 0.96 : " .,:I1’".includes(character) ? 0.38 : 0.75), 0);
  return Math.max(22, Math.min(target, Math.floor(915 / Math.max(ems, 1))));
}

function fitCopy(text: string, target: number, width: number, floor = 12) {
  const estimated = Array.from(text).reduce((sum, glyph) =>
    sum + ("WM@%#".includes(glyph) ? 1.04 : " .,:I1".includes(glyph) ? 0.45 : /[\u0000-\u007f]/.test(glyph) ? 0.82 : 1.15), 0);
  return Math.max(floor, Math.min(target, Math.floor(width / Math.max(estimated, 1))));
}

function FooterNote({ text, color, inset, factor }: { text?: string; color: string; inset: number; factor: number }) {
  if (!text) return null;
  return <Text style={{ position: "absolute", left: 45, bottom: 18 + inset, color,
    fontSize: fitCopy(text, Math.round(23 * factor), 860), fontWeight: 700, whiteSpace: "nowrap" }}>{text}</Text>;
}

function stackColors(theme: SocialStackTheme, colors: SocialColors): SocialStackTheme {
  const canvas = colors.background ?? theme.canvas;
  const header = colors.background ?? theme.header;
  const canvasInk = colors.ink ?? (colors.background ? socialReadableInk(canvas) : undefined);
  const headerInk = colors.background ? socialReadableInk(header) : undefined;
  return { ...theme, canvas, header, name: canvasInk ?? theme.name, date: canvasInk ?? theme.date,
    heading: headerInk ?? theme.heading, kicker: headerInk ?? theme.kicker, range: headerInk ?? theme.range,
    muted: canvasInk ?? theme.muted, rule: colors.accent ?? theme.rule, bar: colors.accent ? 16 : theme.bar };
}

export function WeekSocialOgGraphic({
  format,
  days,
  pageLabel,
  paperSrc,
  tearSrc,
  stickerSrc,
  logoSrc = null,
  rangeLabel,
  templateId,
  headlineId,
  appearance,
}: {
  format: WeekSocialFormat;
  rangeLabel?: string;
  days: WeekSlideDay[];
  pageLabel: string | null;
  paperSrc: string | null;
  tearSrc: string | null;
  stickerSrc: string | null;
  logoSrc?: string | null;
  templateId?: string | null;
  headlineId?: string | null;
  appearance?: SocialAppearance;
}) {
  const template = weekSocialTemplate(templateId);
  const rows = socialPosterRows(days);
  const headline = weekSocialHeadline(headlineId);
  const copy = appearance?.copy ?? {};
  const colors = appearance?.colors ?? {};
  const factor = socialTextSize(appearance?.textSize).scale;
  const title = (copy.headlineText ?? headline.label).toUpperCase();
  const metrics = posterMetrics(format, template.id, rows.length);
  if (template.id === "ticket") {
    return <OgTicket format={format} rows={rows} pageLabel={pageLabel} rangeLabel={rangeLabel} logoSrc={logoSrc} title={title} metrics={metrics} factor={factor} colors={colors} footer={copy.footerText} />;
  }
  const stack = socialPosterStackTheme(template.id);
  if (stack) {
    return <OgStack format={format} rows={rows} pageLabel={pageLabel} rangeLabel={rangeLabel} theme={stackColors(stack, colors)} logoSrc={logoSrc} title={title} metrics={metrics} factor={factor} footer={copy.footerText} />;
  }
  const scale = socialPosterScale(format.id);
  const columns = socialPosterColumns(rows, scale.columns);
  const split = columns.length === 2;
  const dateSize = Math.min(Math.round(scale.date * factor), Math.floor(metrics.rowHeight * 0.35));
  const nameSize = Math.min(Math.round(scale.name * factor), Math.floor(metrics.rowHeight * 0.49));
  const canvas = colors.background ?? SOCIAL_POSTER.cream;
  const listInk = colors.ink ?? (colors.background ? socialReadableInk(canvas) : undefined);
  const headerInk = colors.accent ? socialReadableInk(colors.accent) : SOCIAL_POSTER.title;
  const paperTitle = headline.id === DEFAULT_WEEK_SOCIAL_HEADLINE && !copy.headlineText ? SOCIAL_POSTER.heading : title;

  return (
    <div
      style={{
        width: format.width,
        height: format.height,
        display: "flex",
        flexDirection: "column",
        backgroundColor: canvas,
        fontFamily: "Roboto",
        position: "relative",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          height: scale.header + metrics.storyInset,
          flexShrink: 0,
          position: "relative",
          overflow: "hidden",
          paddingTop: 18 + metrics.storyInset,
          paddingBottom: Math.round(scale.header * 0.18),
        }}
      >
        {paperSrc && !colors.accent ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={paperSrc}
            alt=""
            width={format.width}
            height={scale.header + metrics.storyInset}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: format.width,
              height: scale.header + metrics.storyInset,
              objectFit: "cover",
            }}
          />
        ) : (
          <div
            style={{
              display: "flex",
              position: "absolute",
              inset: 0,
              backgroundColor: colors.accent ?? "#ff6a00",
            }}
          />
        )}
        {stickerSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={stickerSrc} alt="FloBama" width={scale.logo} height={Math.round((scale.logo * 300) / 710)} />
        ) : (
          <Text style={{ fontSize: 54, fontWeight: 700, color: headerInk }}>FloBama</Text>
        )}
        <Text
          style={{
            marginTop: Math.round(scale.title * 0.45),
            fontSize: fitCopy(paperTitle, Math.round(scale.title * factor), 950),
            fontWeight: 700,
            letterSpacing: 1,
            color: headerInk,
            textTransform: "uppercase",
          }}
        >
          {paperTitle}
        </Text>
        {tearSrc && !colors.background ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={tearSrc}
            alt=""
            width={format.width}
            height={Math.round(format.width * (58 / 1080))}
            style={{
              position: "absolute",
              left: 0,
              bottom: -Math.round(format.width * (58 / 1080) * 0.35),
              width: format.width,
            }}
          />
        ) : null}
      </div>

      {rows.length === 0 ? (
        <Text
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            fontSize: Math.round(scale.name * 1.15 * factor),
            fontWeight: 700,
            color: listInk ?? SOCIAL_POSTER.blue,
            textTransform: "uppercase",
            textAlign: "center",
            padding: scale.padX,
            paddingBottom: scale.padX + metrics.storyInset,
          }}
        >
          No public shows this week
        </Text>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: split ? "row" : "column",
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            paddingLeft: scale.padX,
            paddingRight: scale.padX,
            paddingTop: scale.listTop,
            paddingBottom: 36 + metrics.storyInset,
            gap: split ? 32 : metrics.gap,
          }}
        >
          {columns.map((column, index) => (
            <div
              key={index}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                gap: metrics.gap,
              }}
            >
              {column.map((row) => (
                <div
                  key={row.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    width: "100%",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "row",
                      alignItems: "flex-start",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: dateSize,
                        color: listInk ?? SOCIAL_POSTER.ink,
                        textTransform: "uppercase",
                      }}
                    >
                      {row.lead}
                    </Text>
                    <Text
                      style={{
                        fontSize: Math.round(dateSize * 0.55),
                        color: listInk ?? SOCIAL_POSTER.ink,
                        marginTop: 2,
                        textTransform: "uppercase",
                      }}
                    >
                      {row.ordinal}
                    </Text>
                    <Text
                      style={{
                        fontSize: dateSize,
                        fontWeight: 700,
                        color: listInk ?? SOCIAL_POSTER.ink,
                        marginLeft: 8,
                        textTransform: "uppercase",
                      }}
                    >
                      {row.time}
                    </Text>
                  </div>
                  <Text
                    style={{
                      marginTop: 2,
                      fontSize: fitName(row, nameSize),
                      fontWeight: 700,
                      color: listInk ?? SOCIAL_POSTER.blue,
                      textTransform: "uppercase",
                      textAlign: "center",
                    }}
                  >
                    {row.name}
                  </Text>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <FooterNote text={copy.footerText} color={listInk ?? SOCIAL_POSTER.ink} inset={metrics.storyInset} factor={factor} />
      {pageLabel ? (
        <Text
          style={{
            position: "absolute",
            right: 24,
            bottom: 16 + metrics.storyInset,
            fontSize: 16,
            fontWeight: 700,
            letterSpacing: 3,
            color: listInk ?? "#666666",
            textTransform: "uppercase",
          }}
        >
          {pageLabel}
        </Text>
      ) : null}
    </div>
  );
}

function OgStack({
  format,
  rows,
  pageLabel,
  rangeLabel,
  theme,
  logoSrc,
  title,
  metrics,
  factor,
  footer,
}: {
  format: WeekSocialFormat;
  rows: SocialPosterRow[];
  pageLabel: string | null;
  rangeLabel?: string;
  theme: SocialStackTheme;
  logoSrc: string | null;
  title: string;
  metrics: ReturnType<typeof posterMetrics>;
  factor: number;
  footer?: string;
}) {
  const dateSize = Math.min(Math.round(theme.dateSize * factor), Math.floor(metrics.rowHeight * 0.36));
  const nameSize = Math.min(Math.round(theme.nameSize * factor), Math.floor(metrics.rowHeight * 0.50));
  return (
    <div
      style={{
        width: format.width,
        height: format.height,
        display: "flex",
        flexDirection: "column",
        backgroundColor: theme.canvas,
        fontFamily: "Roboto",
        position: "relative",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          height: metrics.headerHeight + metrics.storyInset,
          flexShrink: 0,
          backgroundColor: theme.header,
          paddingTop: metrics.storyInset,
        }}
      >
        {theme.bar > 0 ? (
          <div style={{ display: "flex", height: theme.bar, width: "100%", backgroundColor: theme.rule }} />
        ) : null}
        <div
          style={{
            display: "flex",
            flex: 1,
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 48,
            paddingRight: 48,
            paddingBottom: 12,
          }}
        >
          {logoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoSrc} alt="FloBama" width={SOCIAL_TEMPLATE_LOGO.width} height={SOCIAL_TEMPLATE_LOGO.height} />
          ) : (
            <Text style={{ fontSize: 58, fontWeight: 700, color: theme.kicker }}>FloBama</Text>
          )}
          <Text
            style={{
              marginTop: 18,
              fontSize: fitCopy(title, Math.round(44 * factor), 934),
              fontWeight: 700,
              letterSpacing: 2,
              color: theme.heading,
              textTransform: "uppercase",
            }}
          >
            {title}
          </Text>
          {rangeLabel ? (
            <Text
              style={{
                marginTop: 12,
                fontSize: Math.round(30 * factor),
                fontWeight: 700,
                letterSpacing: 2,
                color: theme.range,
                textTransform: "uppercase",
              }}
            >
              {rangeLabel}
            </Text>
          ) : null}
        </div>
        <div style={{ display: "flex", height: 8, width: "100%", backgroundColor: theme.rule }} />
      </div>
      {rows.length === 0 ? (
        <Text
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            fontSize: Math.round(48 * factor),
            fontWeight: 700,
            color: theme.heading,
            textTransform: "uppercase",
            textAlign: "center",
            paddingLeft: 48,
            paddingRight: 48,
            paddingBottom: metrics.storyInset,
          }}
        >
          No public shows this week
        </Text>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 56,
            paddingRight: 56,
            paddingTop: 24,
            paddingBottom: 36 + metrics.storyInset,
            gap: metrics.gap,
          }}
        >
          {rows.map((row) => (
            <div
              key={row.id}
              style={{
                display: "flex",
                flexDirection: "column",
                width: "100%",
                alignItems: "center",
              }}
            >
              <div style={{ display: "flex", flexDirection: "row", alignItems: "flex-start" }}>
                <Text style={{ fontSize: dateSize, color: theme.date, textTransform: "uppercase" }}>{row.lead}</Text>
                <Text style={{ fontSize: Math.round(dateSize * 0.55), color: theme.date, marginTop: 2, textTransform: "uppercase" }}>{row.ordinal}</Text>
                <Text style={{ fontSize: dateSize, fontWeight: 700, color: theme.date, marginLeft: 8, textTransform: "uppercase" }}>{row.time}</Text>
              </div>
              <Text
                style={{
                  marginTop: 2,
                  fontSize: fitName(row, nameSize),
                  fontWeight: 700,
                  color: theme.name,
                  textTransform: "uppercase",
                  textAlign: "center",
                }}
              >
                {row.name}
              </Text>
            </div>
          ))}
        </div>
      )}
      <FooterNote text={footer} color={theme.muted} inset={metrics.storyInset} factor={factor} />
      {pageLabel ? (
        <Text
          style={{
            position: "absolute",
            right: 24,
            bottom: 16 + metrics.storyInset,
            fontSize: 16,
            fontWeight: 700,
            letterSpacing: 3,
            color: theme.muted,
            textTransform: "uppercase",
          }}
        >
          {pageLabel}
        </Text>
      ) : null}
    </div>
  );
}

function OgTicket({
  format,
  rows,
  pageLabel,
  rangeLabel,
  logoSrc,
  title,
  metrics,
  factor,
  footer,
  colors,
}: {
  format: WeekSocialFormat;
  rows: SocialPosterRow[];
  pageLabel: string | null;
  rangeLabel?: string;
  logoSrc: string | null;
  title: string;
  metrics: ReturnType<typeof posterMetrics>;
  factor: number;
  footer?: string;
  colors: SocialColors;
}) {
  const base = SOCIAL_TICKET_THEME;
  const canvas = colors.background ?? base.canvas;
  const canvasInk = colors.ink ?? (colors.background ? socialReadableInk(canvas) : undefined);
  const headerInk = colors.accent ? socialReadableInk(colors.accent) : undefined;
  const theme = { ...base, canvas, header: colors.accent ?? base.header, chip: colors.accent ?? base.chip,
    heading: headerInk ?? base.heading, kicker: headerInk ?? base.kicker, range: headerInk ?? base.range,
    chipText: headerInk ?? base.chipText, name: canvasInk ?? base.name, muted: canvasInk ?? base.muted };
  const dateSize = Math.min(Math.round(28 * factor), Math.floor(metrics.rowHeight * 0.34));
  const nameSize = Math.min(Math.round(58 * factor), Math.floor(metrics.rowHeight * 0.48));
  const chipPadding = Math.min(10, Math.floor(metrics.rowHeight * 0.06));
  return (
    <div
      style={{
        width: format.width,
        height: format.height,
        display: "flex",
        flexDirection: "column",
        backgroundColor: theme.canvas,
        fontFamily: "Roboto",
        position: "relative",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          height: metrics.headerHeight + metrics.storyInset,
          flexShrink: 0,
          backgroundColor: theme.header,
          paddingTop: metrics.storyInset,
          paddingLeft: 48,
          paddingRight: 48,
        }}
      >
        {logoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoSrc} alt="FloBama" width={SOCIAL_TEMPLATE_LOGO.width} height={SOCIAL_TEMPLATE_LOGO.height} />
        ) : (
          <Text style={{ fontSize: 48, fontWeight: 700, color: theme.kicker }}>FloBama</Text>
        )}
        <Text
          style={{
            marginTop: 14,
            fontSize: fitCopy(title, Math.round(40 * factor), 934),
            fontWeight: 700,
            letterSpacing: 2,
            color: theme.heading,
            textTransform: "uppercase",
          }}
        >
          {title}
        </Text>
        {rangeLabel ? (
          <Text
            style={{
              marginTop: 10,
              fontSize: Math.round(28 * factor),
              fontWeight: 700,
              letterSpacing: 2,
              color: theme.range,
              textTransform: "uppercase",
            }}
          >
            {rangeLabel}
          </Text>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <Text
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            fontSize: Math.round(48 * factor),
            fontWeight: 700,
            color: canvasInk ?? theme.chip,
            textTransform: "uppercase",
            textAlign: "center",
            paddingLeft: 48,
            paddingRight: 48,
            paddingBottom: metrics.storyInset,
          }}
        >
          No public shows this week
        </Text>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 48,
            paddingRight: 48,
            paddingTop: 24,
            paddingBottom: 36 + metrics.storyInset,
            gap: metrics.gap,
          }}
        >
          {rows.map((row) => (
            <div key={row.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%" }}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "flex-start",
                  justifyContent: "center",
                  backgroundColor: theme.chip,
                  paddingTop: chipPadding,
                  paddingBottom: chipPadding,
                  paddingLeft: 22,
                  paddingRight: 22,
                }}
              >
                <Text style={{ fontSize: dateSize, fontWeight: 700, color: theme.chipText, textTransform: "uppercase" }}>{row.lead}</Text>
                <Text style={{ fontSize: Math.round(dateSize * 0.5), color: theme.chipText, marginTop: 2 }}>{row.ordinal}</Text>
                <Text style={{ fontSize: dateSize, fontWeight: 700, color: theme.chipText, marginLeft: 8 }}>{row.time}</Text>
              </div>
              <Text
                style={{
                  marginTop: 8,
                  fontSize: fitName(row, nameSize),
                  fontWeight: 700,
                  color: theme.name,
                  textTransform: "uppercase",
                  textAlign: "center",
                }}
              >
                {row.name}
              </Text>
            </div>
          ))}
        </div>
      )}
      <FooterNote text={footer} color={theme.muted} inset={metrics.storyInset} factor={factor} />
      {pageLabel ? (
        <Text
          style={{
            position: "absolute",
            right: 24,
            bottom: 16 + metrics.storyInset,
            fontSize: 16,
            fontWeight: 700,
            letterSpacing: 3,
            color: theme.muted,
            textTransform: "uppercase",
          }}
        >
          {pageLabel}
        </Text>
      ) : null}
    </div>
  );
}
