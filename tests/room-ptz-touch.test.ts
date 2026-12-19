// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CameraPtzPad } from "@/components/cameras/camera-ptz-pad";
import { freshestRoomSample } from "@/lib/cameras/latest-ptz-input";
import { roomQueueDisposition } from "../clients/mac-camera-connector/lib/room-ptz.mjs";

it("dispatches a touch down move before stop, even if Safari cannot capture the pointer", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10000);
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(globalThis, "React", React);
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  let finish!: () => void;
  const onCommand = vi.fn((..._args: unknown[]) => new Promise<void>(resolve => {finish = resolve;}));
  const onStop = vi.fn();
  const touch = (name: string) => Object.assign(new Event(name,{bubbles:true,cancelable:true}),{
    pointerId:1, pointerType:"touch", buttons:name==="pointerdown" ? 1 : 0,
  });
  try {
    await act(async () => view.render(createElement(CameraPtzPad,{
      roomView:true,speed:8,speeds:[8],presets:[],supportsZoom:true,supportsFocus:false,supportsPresetSave:false,
      onSpeedChange:vi.fn(),onCommand,onStop,onRelease:vi.fn(),
    })));
    const down = host.querySelector<HTMLButtonElement>('[aria-label="Tilt down"]')!;
    down.setPointerCapture = () => { throw new DOMException("Touch pointer released","NotFoundError"); };
    await act(async () => {down.dispatchEvent(touch("pointerdown"));});
    expect(onCommand).toHaveBeenCalledExactlyOnceWith("ptz_move",{direction:"down",speed:8},10000);
    vi.setSystemTime(10200);
    await act(async () => {down.dispatchEvent(touch("pointerup"));});
    expect(onStop).not.toHaveBeenCalled();

    // An authenticated web insert at 1.2s and an independent booth poll at
    // 1.3s previously failed the shared 900ms end-to-end deadline.
    const sampledAt = freshestRoomSample(onCommand.mock.calls[0]?.[2],11200);
    expect(sampledAt).toBe(10000);
    const motion = {kind:"ptz_move",payload:{direction:"down",speed:8,roomSampleAt:sampledAt},expiresAt:new Date(13700).toISOString()};
    expect(roomQueueDisposition(motion,motion,11300)).toBeNull();
    expect(roomQueueDisposition(motion,motion,11800)).toBe("expired");
    await act(async () => {finish();});
    expect(onStop).toHaveBeenCalledOnce();
  } finally {
    act(() => view.unmount());
    host.remove();
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis,"React");
    Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
  }
});
