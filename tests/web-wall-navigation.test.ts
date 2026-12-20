import { expect, it } from "vitest";
import { webWallHref, webWallSection, webWallSections } from "@/lib/screens/web-wall-navigation";

it("opens Live and keeps setup and management out of limited accounts", () => {
  expect(webWallSection(undefined,false,true,true)).toBe("live");
  expect(webWallSections(false,false).map((entry)=>entry.key)).toEqual(["live","schedule"]);
  expect(webWallSection("setup",false,false,true)).toBe("live");
  expect(webWallSection("scenes",false,false,true)).toBe("live");
  expect(webWallSection("recordings",false,true,false)).toBe("live");
  expect(webWallSection("recordings",false,true,true)).toBe("recordings");
  expect(webWallSection("unknown",false,true,true)).toBe("live");
});

it("preserves existing direct playlist URLs and keeps playlist actions on the Schedule screen", () => {
  expect(webWallSection(undefined,true,true,true)).toBe("schedule");
  expect(webWallHref("schedule","example")).toBe("/screens?wall=schedule&ledPlaylist=example");
  expect(webWallHref("setup","example")).toBe("/screens?wall=setup");
  expect(webWallHref("live")).toBe("/screens");
});
