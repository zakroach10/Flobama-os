// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardRoomView } from "@/components/dashboard/dashboard-room-view";

const events = vi.hoisted(() => ({ mounted: [] as string[], removed: [] as string[] }));
vi.mock("@/components/cameras/live-room-preview", async () => {
  const { createElement, useEffect } = await import("react");
  return {
    LiveRoomPreview({ cameraId, title, autoStart }: { cameraId: string; title: string; autoStart?: boolean }) {
      useEffect(() => {
        events.mounted.push(cameraId);
        return () => { events.removed.push(cameraId); };
      }, [cameraId]);
      return createElement("button", null, (autoStart ? "Autoplay: " : "Start Live View: ") + title);
    },
  };
});

let element: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(globalThis, "React", React);
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
  events.mounted.length = 0;
  events.removed.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  element.remove();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  Reflect.deleteProperty(globalThis, "React");
});

it("autoplays the default camera and ends the old player on camera switch or close", () => {
  act(() => root.render(createElement(DashboardRoomView, { cameras: [
    {id:"stage",title:"Main Stage"},{id:"side",title:"Stage Right"},
  ] })));
  const details = element.querySelector("details")!;
  expect(details.open).toBe(true);
  expect(events.mounted).toEqual(["stage"]);
  expect(element.textContent).toContain("Autoplay: Main Stage");
  const camera = element.querySelector("select")!;
  act(() => {
    camera.value = "side";
    camera.dispatchEvent(new Event("change", {bubbles: true}));
  });
  expect(events.removed).toContain("stage");
  expect(element.textContent).toContain("Autoplay: Stage Right");
  act(() => {
    details.open = false;
    details.dispatchEvent(new Event("toggle", {bubbles: true}));
  });
  expect(events.removed).toEqual(["stage","side"]);
  expect(element.textContent).not.toContain("Autoplay:");
});

it("does not offer a player for an unpaired booth", () => {
  act(() => root.render(createElement(DashboardRoomView, { cameras: [] })));
  expect(element.textContent).toContain("No room camera is ready");
  expect(events.mounted).toEqual([]);
});
