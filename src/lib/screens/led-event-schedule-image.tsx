import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import {
  LED_SCHEDULE_HEIGHT, LED_SCHEDULE_WIDTH, splitLedScheduleTitle, type LedScheduleLayout,
} from "./led-event-schedule";

export async function renderLedEventScheduleImage(layout: LedScheduleLayout, pageIndex: number) {
  // Literal paths keep the deployment's file trace limited to these files.
  const [logo, regular, bold] = await Promise.all([
    readFile(join(process.cwd(), "public/flobama-logo.png")),
    readFile(join(process.cwd(), "public/fonts/Roboto-Regular.ttf")),
    readFile(join(process.cwd(), "public/fonts/Roboto-Bold.ttf")),
  ]);
  const rows = layout.pages[pageIndex] ?? [];
  const firstLength = Math.ceil(rows.length / 2);
  const columns = [rows.slice(0, firstLength), rows.slice(firstLength)].filter((column) => column.length);
  const logoUri = `data:image/png;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    <div style={{
      display: "flex", flexDirection: "column", width: LED_SCHEDULE_WIDTH, height: LED_SCHEDULE_HEIGHT,
      backgroundColor: "#101826", padding: "64px 90px 46px", color: "#fbf1db", fontFamily: "Roboto",
    }}>
      <div style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", marginBottom: 32 }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ color: "#ffa849", fontSize: 30, fontWeight: 700, letterSpacing: 3 }}>
            {layout.rangeLabel.toUpperCase()}
          </div>
          <div style={{ fontSize: 92, lineHeight: 1, letterSpacing: -2, fontWeight: 700 }}>Event Schedule</div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUri} width={380} height={124} alt="FloBama Music Hall" />
      </div>
      <div style={{ display: "flex", width: "100%", height: 4, backgroundColor: "#f18341" }} />
      <div style={{ display: "flex", width: "100%", flex: 1, alignItems: "center", justifyContent: "center", gap: 42 }}>
        {columns.map((column, index) => (
          <div key={index} style={{ display: "flex", flexDirection: "column", width: 849, gap: 14 }}>
            {column.map((item) => (
              <div key={item.id} style={{
                display: "flex", flexDirection: "column", justifyContent: "center", backgroundColor: "#1c2a40",
                borderRadius: 10, borderLeft: "6px solid #f18341", minHeight: 145, padding: "14px 25px", overflow: "hidden",
              }}>
                <div style={{ display: "flex", color: "#ffb477", fontSize: 29, letterSpacing: 1, fontWeight: 700 }}>
                  {item.when.toUpperCase()}
                </div>
                {splitLedScheduleTitle(item.title).map((line, lineNumber) => (
                  <div key={lineNumber} style={{ display: "flex", fontSize: 39, lineHeight: 1.12, fontWeight: 700, whiteSpace: "nowrap" }}>
                    {line}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div style={{
        display: "flex", justifyContent: "space-between", width: "100%", borderTop: "2px solid #394b63",
        paddingTop: 20, color: "#e0e6ee", fontSize: 27,
      }}>
        <div>FLOBAMADOWNTOWN.COM</div>
        {layout.pages.length > 1 ? <div>{`SLIDE ${pageIndex + 1} OF ${layout.pages.length}`}</div> : <div>FLOBAMA MUSIC HALL</div>}
      </div>
    </div>,
    { width: LED_SCHEDULE_WIDTH, height: LED_SCHEDULE_HEIGHT,
      fonts: [
        { name: "Roboto", data: regular, weight: 400, style: "normal" },
        { name: "Roboto", data: bold, weight: 700, style: "normal" },
      ],
      headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" },
    },
  );
}
