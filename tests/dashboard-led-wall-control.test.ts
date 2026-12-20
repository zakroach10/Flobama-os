// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LedWallControl } from "@/components/dashboard/led-wall-control";

const mocks = vi.hoisted(() => ({ activate: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/actions/led-wall", () => ({ activateLedWallSceneAction: mocks.activate }));
vi.mock("@/actions/display-devices", () => ({ getLedRunnerLinkAction: vi.fn(), requestDisplaySafeRefreshAction: vi.fn() }));

afterEach(() => { mocks.activate.mockReset(); mocks.refresh.mockReset(); });

async function withControl(canActivate: boolean, run: () => Promise<void>) {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(globalThis, "React", React);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(LedWallControl, {
      scenes: [{ id: "old", title: "House", detail: "Image" }, { id: "new", title: "Artist", detail: "Video" }],
      activeSceneId: "old",
      runner: { online: true, label: "Runner connected", deviceId: "runner", programScene: "OBS Program", pendingDownloads: 0 },
      canActivate, canPushUpdate: false, setupHref: null,
    })));
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Preview Artist"]')!.click());
    expect(mocks.activate).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("This preview does not change the wall");
    await run();
  } finally {
    act(() => root.unmount());
    host.remove();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    Reflect.deleteProperty(globalThis, "React");
  }
}

const goLive = () => [...document.querySelectorAll("button")].find((button) => button.textContent === "Go live");

it("requires a separate live action and never calls an accepted request verified playback", async () => {
  mocks.activate.mockResolvedValue({ ok: true, message: "Artist is live" });
  await withControl(true, async () => {
    await act(async () => goLive()!.click());
    expect(mocks.activate).toHaveBeenCalledExactlyOnceWith({ sceneId: "new" });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Wall playback is not verified");
    expect(document.body.textContent).not.toContain("Artist is live");
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});

it("does not claim acceptance when the connection fails", async () => {
  mocks.activate.mockRejectedValue(new Error("disconnected"));
  await withControl(true, async () => {
    await act(async () => goLive()!.click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Check the wall before retrying");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

it("allows preview without presenting a live button to a restricted operator", async () => {
  await withControl(false, async () => {
    expect(goLive()).toBeUndefined();
    expect(mocks.activate).not.toHaveBeenCalled();
  });
});
