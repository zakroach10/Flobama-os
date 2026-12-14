import { socialImageLayout, wrapSocialLines, type SocialImageSizeId } from "@/lib/events/social-image";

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
}: {
  size: SocialImageSizeId;
  title: string;
  whenLabel: string | null;
  whereLabel: string | null;
  hostLabel: string | null;
  visualizerSrc: string | null;
}) {
  const layout = socialImageLayout(size);
  const titleLines = wrapSocialLines(title, layout.titleChars, 3);
  const whereLines = wrapSocialLines(whereLabel ?? "", layout.metaChars, 2);
  const hostLines = wrapSocialLines(hostLabel ?? "", layout.metaChars, 1);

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
        {visualizerSrc ? (
          // The wall shows the visualizer with object-contain on this same field.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={visualizerSrc}
            alt=""
            width={layout.width}
            height={layout.heroHeight}
            style={{ objectFit: "contain" }}
          />
        ) : (
          <div
            style={{
              display: "flex",
              fontSize: size === "story" ? 92 : 76,
              fontWeight: 700,
              letterSpacing: 10,
              color: LED_CREAM,
            }}
          >
            FLOBAMA
          </div>
        )}
      </div>
      <div style={{ display: "flex", width: layout.width, height: layout.bar, backgroundColor: LED_ACCENT }} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: layout.width,
          height: layout.footer,
          padding: "32px 72px 40px",
          backgroundColor: LED_FIELD,
        }}
      >
        <Line size={22} color={LED_ACCENT} tracking={6}>
          FLOBAMA
        </Line>
        {titleLines.map((line, index) => (
          <Line key={`title-${index}`} size={layout.titleSize} color={LED_CREAM} marginTop={index === 0 ? 16 : 4}>
            {line}
          </Line>
        ))}
        {whenLabel ? (
          <Line size={layout.whenSize} color={LED_CREAM} marginTop={18}>
            {whenLabel}
          </Line>
        ) : null}
        {whereLines.map((line, index) => (
          <Line key={`where-${index}`} size={layout.metaSize} color={LED_MUTED} weight={500} marginTop={index === 0 ? 14 : 4}>
            {line}
          </Line>
        ))}
        {hostLines.map((line, index) => (
          <Line key={`host-${index}`} size={layout.metaSize} color={LED_MUTED} weight={500} marginTop={index === 0 ? 8 : 4}>
            {line}
          </Line>
        ))}
      </div>
    </div>
  );
}
