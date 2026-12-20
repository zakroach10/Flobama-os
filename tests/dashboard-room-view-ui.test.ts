// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardRoomView } from "@/components/dashboard/dashboard-room-view";

const events = vi.hoisted(() => ({
  mounted: [] as string[],
  removed: [] as string[],
  recall: vi.fn(),
  live: new Map<string, (live: boolean, id?: string) => void>(),
}));
vi.mock("@/actions/cameras", () => ({ issueCameraCommandAction: events.recall }));
vi.mock("@/components/cameras/live-room-preview", async () => {
  const { createElement, useEffect } = await import("react");
  return {
    LiveRoomPreview({ cameraId, title, autoStart, onLiveChange }: {
      cameraId: string; title: string; autoStart?: boolean; onLiveChange?: (live: boolean, id?: string) => void;
    }) {
      useEffect(() => {
        if (onLiveChange) events.live.set(cameraId, onLiveChange);
        return () => { events.live.delete(cameraId); };
      }, [cameraId, onLiveChange]);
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
  events.live.clear();
  events.recall.mockReset();
  events.recall.mockResolvedValue({ ok: true, message: "Command queued." });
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

it("sends a saved preset only for the current live viewing session", async () => {
  act(() => root.render(createElement(DashboardRoomView, { cameras: [
    { id: "room", title: "Room 1", externalControlsOn: true, presets: [{ id: "7", label: "Stage wide" }] },
    { id: "side", title: "Room 2", externalControlsOn: true, presets: [{ id: "4", label: "Side stage" }] },
  ] })));
  const preset = (label: string) => [...element.querySelectorAll("button")].find((b) => b.textContent === label)!;

  expect(preset("Stage wide").disabled).toBe(true);
  act(() => events.live.get("room")!(true)); // Picture is not enough; the current session must have an ID.
  expect(preset("Stage wide").disabled).toBe(true);
  act(() => events.live.get("room")!(true, "viewer-session"));
  await act(async () => {
    preset("Stage wide").click();
    preset("Stage wide").click();
  });
  expect(events.recall).toHaveBeenCalledExactlyOnceWith(
    { cameraId: "room", kind: "ptz_preset_recall", payload: { presetId: "7" } }, undefined, "viewer-session",
  );
  expect(element.textContent).toContain("Sent request for Stage wide.");

  act(() => events.live.get("room")!(false));
  expect(preset("Stage wide").disabled).toBe(true);
  act(() => events.live.get("room")!(true, "new-session"));
  expect(element.textContent).not.toContain("Sent request for Stage wide.");
  act(() => {
    const select = element.querySelector("select")!;
    select.value = "side";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(preset("Side stage").disabled).toBe(true);
  expect(events.recall).toHaveBeenCalledTimes(1);
});

it("keeps presets disabled when booth controls are off, even when video is live", () => {
  act(() => root.render(createElement(DashboardRoomView, { cameras: [
    { id: "room", title: "Room 1", externalControlsOn: false, presets: [{ id: "2", label: "Front tables" }] },
  ] })));
  act(() => events.live.get("room")!(true, "viewer-session"));
  const button = [...element.querySelectorAll("button")].find((b) => b.textContent === "Front tables")!;
  expect(button.disabled).toBe(true);
  act(() => button.click());
  expect(events.recall).not.toHaveBeenCalled();
  expect(element.textContent).toContain("Camera controls are off at the booth");
});
