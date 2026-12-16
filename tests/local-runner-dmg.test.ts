import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { LOCAL_RUNNER_DMG_HREF, LOCAL_RUNNER_VERSION } from "@/lib/constants";

function diskImageText(bytes: Buffer) {
  const trailer = bytes.subarray(bytes.byteLength - 512);
  const xmlOffset = Number(trailer.readBigUInt64BE(216));
  const xmlLength = Number(trailer.readBigUInt64BE(224));
  const xml = bytes.subarray(xmlOffset, xmlOffset + xmlLength).toString("utf8");
  const blocks = xml.match(/<data>([\s\S]*?)<\/data>/g) ?? [];
  let text = "";
  for (const block of blocks) {
    const encoded = block.replace(/<\/?data>/g, "").replace(/\s/g, "");
    const mish = Buffer.from(encoded, "base64");
    if (mish.byteLength < 204) continue;
    const runs = mish.readUInt32BE(200);
    let cursor = 204;
    for (let index = 0; index < runs; index += 1) {
      const type = mish.readUInt32BE(cursor);
      const compOffset = Number(mish.readBigUInt64BE(cursor + 24));
      const compLength = Number(mish.readBigUInt64BE(cursor + 32));
      cursor += 40;
      if (type !== 0x80000005) continue;
      text += inflateSync(bytes.subarray(compOffset, compOffset + compLength)).toString("latin1");
    }
  }
  return text;
}

describe("Local Runner disk image", () => {
  it("ships the current wall player, including the LED timer takeover", () => {
    expect(LOCAL_RUNNER_DMG_HREF).toBe(`/downloads/FloBama-Local-Runner-${LOCAL_RUNNER_VERSION}.dmg`);
    const player = readFileSync(path.join(process.cwd(), "clients/local-runner/wall-player/player.js"), "utf8");
    expect(player).toContain("function refreshTimer()");
    expect(player).toContain("/api/public/v1/screens/led/timer");
    expect(player).toContain("if (timerSnapshot?.active)");

    const file = path.join(process.cwd(), "public", LOCAL_RUNNER_DMG_HREF);
    const bytes = readFileSync(file);
    expect(bytes.subarray(bytes.byteLength - 512, bytes.byteLength - 508).toString()).toBe("koly");
    const text = diskImageText(bytes);
    expect(text).toContain(`FloBama Local Runner ${LOCAL_RUNNER_VERSION}`);
    expect(text).toContain("function ledTimerElapsedMs");
    expect(text).toContain("function refreshTimer()");
    expect(text).toContain("/api/public/v1/screens/led/timer");
    expect(text).toContain("if (timerSnapshot?.active)");
    expect(text).not.toContain("FloBama-Local-Runner-1.3.2.dmg");
  });
});
