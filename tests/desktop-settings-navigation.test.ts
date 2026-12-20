// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it, vi } from "vitest";

it("separates authorized desktop settings and keeps advanced setup collapsed", () => {
  const html = readFileSync("clients/occupancy-client/local-ui.html", "utf8");
  const dom = new JSDOM(html.replace("poll();setInterval(poll,900);", ""), {
    runScripts: "dangerously",
    beforeParse(window) {
      window.fetch = vi.fn(() => Promise.reject(new Error("Offline test fixture")));
    },
  });
  const { window } = dom;
  const doc = window.document;
  const query = (s: string) => doc.querySelector<HTMLElement>(s)!;
  const visible = (s: string) => !query(s).closest("[hidden]");
  const profile = (configureRunner: boolean, roomWorkerAllowed: boolean) =>
    window.eval(`current={desktop:{name:"Test",role:"admin",localSettings:true,configureRunner:${configureRunner},modules:["admin"]},roomWorkerAllowed:${roomWorkerAllowed}};renderDesktop(current);`);
  try {
    window.eval("refreshDirectWall=async()=>{};control=async()=>{};");
    profile(true, true);
    query('.nav[data-page="settings"]').click();
    expect(visible("#settingsUpdates")).toBe(true);
    expect(visible("#directWallDisplay")).toBe(false);
    expect(visible("#roomWorkerSource")).toBe(false);

    query('[data-settings="wall"]').click();
    expect(visible("#directWallDisplay")).toBe(true);
    expect(visible("#openRunner")).toBe(true);
    const advanced = query("#runnerObsHost").closest("details")!;
    expect(advanced.open).toBe(false);
    expect(query('[data-settings="wall"]').getAttribute("aria-current")).toBe("page");

    query('[data-settings="cameras"]').click();
    expect(visible("#roomWorkerSource")).toBe(true);
    expect(visible("#directWallDisplay")).toBe(false);
    profile(false, false);
    expect(visible('[data-settings="cameras"]')).toBe(false);
    expect(visible('[data-settings="wall"]')).toBe(false);
    expect(visible("#settingsUpdates")).toBe(true);
  } finally { window.close(); }
});
