// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FloBamaOpenStat, FLOBAMA_OPENING_START_MS, formatFloBamaOpenTime } from "@/components/dashboard/flobama-open-stat";

it("computes exact wall-clock elapsed seconds from the Florence opening time", () => {
  expect(new Date(FLOBAMA_OPENING_START_MS).toISOString()).toBe("2011-07-26T22:00:00.000Z");
  expect(formatFloBamaOpenTime(FLOBAMA_OPENING_START_MS-1)).toEqual({ days:0,clock:"00:00:00" });
  expect(formatFloBamaOpenTime(FLOBAMA_OPENING_START_MS+90061999)).toEqual({ days:1,clock:"01:01:01" });
});

it("ticks on exact second boundaries and cleans up on unmount", async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(FLOBAMA_OPENING_START_MS+500);
  Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);
  Reflect.set(globalThis,"React",React);
  const rootElement=document.createElement("div");
  const view=createRoot(rootElement);
  try {
    await act(async()=>view.render(createElement(FloBamaOpenStat,{initialNowMs:FLOBAMA_OPENING_START_MS})));
    expect(rootElement.textContent).toContain("00:00:00");
    await act(async()=>vi.advanceTimersByTimeAsync(499));
    expect(rootElement.textContent).toContain("00:00:00");
    await act(async()=>vi.advanceTimersByTimeAsync(1));
    expect(rootElement.textContent).toContain("00:00:01");
  } finally {
    act(()=>view.unmount());
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis,"React");
    Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
  }
});
