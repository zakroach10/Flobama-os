import {
  facebookCoverSafeArea,
  socialImageLayout,
  wrapSocialLines,
  type SocialImageSizeId,
} from "@/lib/events/social-image";

const LED_FIELD = "#100e0c";
const LED_CREAM = "#f7efe6";
const LED_MUTED = "#c9b8aa";
const LED_ACCENT = "#e4572e";

function Line({
  children,
  size,
  color,
  weight = 700,
  marginTop = 0,
  tracking = 0,
}: {
  children: string;
  size: number;
  color: string;
  weight?: number;
  marginTop?: number;
  tracking?: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        marginTop,
        fontSize: size,
        fontWeight: weight,
        color,
        letterSpacing: tracking,
        lineHeight: 1.15,
      }}
    >
      {children}
    </div>
  );
}

/**
 * Social card that places the artist LED visualizer the way the wall does:
 * contained on the dark LED field, with the public title and Chicago start
 * underneath.
 */
export function EventSocialOgGraphic({
  size,
  title,
  whenLabel,
  whereLabel,
  hostLabel,
  visualizerSrc,
  includeDetails = true,
}: {
  size: SocialImageSizeId;
  title: string;
  whenLabel: string | null;
  whereLabel: string | null;
  hostLabel: string | null;
  visualizerSrc: string | null;
  /** Cover photos omit the footer unless staff ask for it. Square and story always include it. */
  includeDetails?: boolean;
}) {
  const layout = socialImageLayout(size);
  const showDetails = size === "cover" ? includeDetails : true;
  const titleLines = wrapSocialLines(title, layout.titleChars, size === "cover" ? 2 : 3);
  const whereLines = wrapSocialLines(whereLabel ?? "", layout.metaChars, 2);
  const hostLines = wrapSocialLines(hostLabel ?? "", layout.metaChars, 1);

  if (size === "cover") {
    const safe = facebookCoverSafeArea();
    const heroHeight = showDetails ? layout.heroHeight : safe.height;
    return (
      <div
        style={{
          width: layout.width,
          height: layout.height,
          display: "flex",
          paddingTop: safe.insetTop,
          paddingRight: safe.insetX,
          paddingBottom: safe.insetBottom,
          paddingLeft: safe.insetX,
          backgroundColor: LED_FIELD,
          backgroundImage: "radial-gradient(ellipse at top, #3a241c 0%, #100e0c 70%)",
          fontFamily: "Roboto",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: safe.width,
            height: safe.height,
          }}
        >
          <VisualizerFrame
            width={safe.width}
            height={heroHeight}
            visualizerSrc={visualizerSrc}
            wordmarkSize={84}
          />
          {showDetails ? (
            <DetailsFooter
              width={safe.width}
              height={layout.footer}
              bar={layout.bar}
              padding="20px 48px 24px"
              titleSize={layout.titleSize}
              whenSize={layout.whenSize}
              metaSize={layout.metaSize}
              titleLines={titleLines}
              whenLabel={whenLabel}
              whereLines={whereLines}
              hostLines={hostLines}
            />
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        width: layout.width,
        height: layout.height,
        display: "flex",
        flexDirection: "column",
        backgroundColor: LED_FIELD,
        fontFamily: "Roboto",
      }}
    >
      <div
        style={{
          display: "flex",
          width: layout.width,
          height: layout.heroHeight,
          alignItems: "center",
          justifyContent: "center",
          backgroundImage: "radial-gradient(ellipse at top, #3a241c 0%, #100e0c 70%)",
          backgroundColor: LED_FIELD,
        }}
      >
        <VisualizerFrame
          width={layout.width}
          height={layout.heroHeight}
          visualizerSrc={visualizerSrc}
          wordmarkSize={size === "story" ? 92 : 76}
        />
      </div>
      <DetailsFooter
        width={layout.width}
        height={layout.footer}
        bar={layout.bar}
        padding="32px 72px 40px"
        titleSize={layout.titleSize}
        whenSize={layout.whenSize}
        metaSize={layout.metaSize}
        titleLines={titleLines}
        whenLabel={whenLabel}
        whereLines={whereLines}
        hostLines={hostLines}
      />
    </div>
  );
}

function VisualizerFrame({
  width,
  height,
  visualizerSrc,
  wordmarkSize,
}: {
  width: number;
  height: number;
  visualizerSrc: string | null;
  wordmarkSize: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        width,
        height,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
      }}
    >
      {visualizerSrc ? (
        // The wall shows the visualizer with object-contain on this same field.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={visualizerSrc} alt="" width={width} height={height} style={{ objectFit: "contain" }} />
      ) : (
        <div
          style={{
            display: "flex",
            fontSize: wordmarkSize,
            fontWeight: 700,
            letterSpacing: 10,
            color: LED_CREAM,
          }}
        >
          FLOBAMA
        </div>
      )}
    </div>
  );
}

function DetailsFooter({
  width,
  height,
  bar,
  padding,
  titleSize,
  whenSize,
  metaSize,
  titleLines,
  whenLabel,
  whereLines,
  hostLines,
}: {
  width: number;
  height: number;
  bar: number;
  padding: string;
  titleSize: number;
  whenSize: number;
  metaSize: number;
  titleLines: string[];
  whenLabel: string | null;
  whereLines: string[];
  hostLines: string[];
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", width, height: height + bar, backgroundColor: LED_FIELD }}>
      <div style={{ display: "flex", width, height: bar, backgroundColor: LED_ACCENT }} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width,
          height,
          padding,
          backgroundColor: LED_FIELD,
        }}
      >
        <Line size={22} color={LED_ACCENT} tracking={6}>
          FLOBAMA
        </Line>
        {titleLines.map((line, index) => (
          <Line key={`title-${index}`} size={titleSize} color={LED_CREAM} marginTop={index === 0 ? 16 : 4}>
            {line}
          </Line>
        ))}
        {whenLabel ? (
          <Line size={whenSize} color={LED_CREAM} marginTop={18}>
            {whenLabel}
          </Line>
        ) : null}
        {whereLines.map((line, index) => (
          <Line key={`where-${index}`} size={metaSize} color={LED_MUTED} weight={500} marginTop={index === 0 ? 14 : 4}>
            {line}
          </Line>
        ))}
        {hostLines.map((line, index) => (
          <Line key={`host-${index}`} size={metaSize} color={LED_MUTED} weight={500} marginTop={index === 0 ? 8 : 4}>
            {line}
          </Line>
        ))}
      </div>
    </div>
  );
}
