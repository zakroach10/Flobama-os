// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardRoomView } from "@/components/dashboard/dashboard-room-view";

const events = vi.hoisted(() => ({
  mounted: [] as string[],
  removed: [] as string[],
  recall: vi.fn(),
  renew: vi.fn(),
  release: vi.fn(),
  timing: vi.fn(),
  direct: new Map<string, (send: ((...args: unknown[]) => boolean) | null, ready: boolean) => void>(),
  live: new Map<string, (live: boolean, id?: string) => void>(),
}));
vi.mock("@/actions/cameras", () => ({ issueCameraCommandAction: events.recall, renewCameraLeaseAction: events.renew, releaseCameraLeaseAction: events.release }));
vi.mock("@/components/cameras/live-room-preview", async () => {
  const { createElement, useEffect } = await import("react");
  return {
    LiveRoomPreview({ cameraId, title, autoStart, onLiveChange, showTiming, onDirectPtz }: {
      cameraId: string; title: string; autoStart?: boolean; onLiveChange?: (live: boolean, id?: string) => void;
      showTiming?: boolean; onDirectPtz?: (send: ((...args: unknown[]) => boolean) | null, ready: boolean) => void;
    }) {
      useEffect(() => {
        if (onLiveChange) events.live.set(cameraId, onLiveChange);
        return () => { events.live.delete(cameraId); };
      }, [cameraId, onLiveChange]);
      useEffect(() => {
        events.timing(showTiming);
        if (onDirectPtz) events.direct.set(cameraId, onDirectPtz);
        return () => { events.direct.delete(cameraId); };
      }, [cameraId, onDirectPtz, showTiming]);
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
  events.direct.clear();
  events.timing.mockClear();
  events.renew.mockReset().mockResolvedValue({ok:true});
  events.release.mockReset().mockResolvedValue({ok:true});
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

const findButton = (label: string) => [...element.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
const room = { id: "room", title: "Room 1", externalControlsOn: true, movement: { speeds: [4,8,12], zoom: true } };

it("uses the same player through fullscreen and permits deliberate hiding and restoring", async () => {
  vi.useFakeTimers();
  try {
    act(() => root.render(createElement(DashboardRoomView, { cameras: [room] })));
    const surface = element.querySelector(".flo-dashboard-room-surface")!;
    expect(events.timing).toHaveBeenCalledWith(false);
    await act(async () => findButton("Fullscreen").click());
    expect(surface.hasAttribute("data-room-expanded")).toBe(true);
    await act(async () => vi.advanceTimersByTime(2700));
    expect(surface.hasAttribute("data-controls-visible")).toBe(false);
    act(() => surface.dispatchEvent(new Event("pointermove", { bubbles: true })));
    expect(surface.hasAttribute("data-controls-visible")).toBe(true);
    act(() => findButton("Hide controls").click());
    act(() => surface.dispatchEvent(new Event("pointermove", { bubbles: true })));
    expect(surface.hasAttribute("data-controls-visible")).toBe(false);
    act(() => findButton("Show controls").click());
    expect(surface.hasAttribute("data-controls-visible")).toBe(true);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(surface.hasAttribute("data-room-expanded")).toBe(false);
    expect(events.mounted).toEqual(["room"]);
    expect(events.removed).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it("gates movement on a live, armed session and stops direct zoom when hidden", async () => {
  vi.useFakeTimers();
  try {
    const send = vi.fn(() => true);
    act(() => root.render(createElement(DashboardRoomView, { cameras: [room] })));
    const zoom = element.querySelector('[aria-label="Zoom rocker"]')!;
    const press = () => zoom.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowUp", bubbles:true}));
    expect(zoom.getAttribute("aria-disabled")).toBe("true");
    act(() => events.live.get("room")!(true, "viewer-session"));
    act(() => events.direct.get("room")!(send, false));
    act(() => press());
    expect(send).not.toHaveBeenCalled();
    await act(async () => findButton("Enable camera controls").click());
    expect(events.renew).toHaveBeenCalledExactlyOnceWith({cameraId:"room"});
    act(() => events.direct.get("room")!(send, true));
    await act(async () => findButton("Fullscreen").click());
    await act(async () => press());
    expect(send).toHaveBeenCalledWith("ptz_zoom", expect.objectContaining({direction:"in"}));
    await act(async () => findButton("Hide controls").click());
    expect(send).toHaveBeenCalledWith("ptz_stop");
    const count = send.mock.calls.length;
    await act(async () => vi.advanceTimersByTime(700));
    expect(send).toHaveBeenCalledTimes(count);
    expect(events.recall).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});
