// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CameraPtzPad } from "@/components/cameras/camera-ptz-pad";
import { joystickSpeed, projectJoystick } from "@/lib/cameras/joystick";
import { playPtzHaptic } from "@/lib/cameras/ptz-haptics";

it("uses a deadzone, resolves diagonals, and clamps the visual thumb",()=>{
  expect(projectJoystick(3,-5,50)).toEqual({x:0,y:0,direction:null,strength:0});
  expect(projectJoystick(100,0,40)).toEqual({x:40,y:0,direction:"right",strength:1});
  expect(projectJoystick(-20,-20,50).direction).toBe("up_left");
  expect(projectJoystick(4,30,50).direction).toBe("down");
});

it("drops stale drag samples and stops when a touch ends outside the joystick", async()=>{
  vi.useFakeTimers();vi.setSystemTime(10_000);
  Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);Reflect.set(globalThis,"React",React);
  const host=document.createElement("div");document.body.append(host);
  const root=createRoot(host);
  const stop=vi.fn(), active=vi.fn();
  let finish!:()=>void;
  const cmd=vi.fn((..._args:unknown[])=>new Promise<void>(resolve=>{finish=resolve}));
  const pointer=(type:string,x:number,y:number)=>Object.assign(new Event(type,{bubbles:true,cancelable:true}),{
    pointerId:1,pointerType:"touch",buttons:1,clientX:x,clientY:y,
  });
  try{
    await act(async()=>root.render(createElement(CameraPtzPad,{
      joystick:true,roomView:true,speed:8,speeds:[8],presets:[],supportsZoom:true,supportsFocus:false,supportsPresetSave:false,
      onSpeedChange:vi.fn(),onCommand:cmd,onStop:stop,onRelease:vi.fn(),onActiveChange:active,
    })));
    const stick=host.querySelector('[aria-label^="Pan and tilt joystick"]')!;
    vi.spyOn(stick,"getBoundingClientRect").mockReturnValue({left:0,top:0,width:160,height:160} as DOMRect);
    await act(async()=>stick.dispatchEvent(pointer("pointerdown",80,80)));
    expect(cmd).not.toHaveBeenCalled();
    await act(async()=>stick.dispatchEvent(pointer("pointermove",137,80)));
    expect(cmd).toHaveBeenCalledExactlyOnceWith("ptz_move",{direction:"right",speed:8},10000);
    await act(async()=>stick.dispatchEvent(pointer("pointermove",80,135)));
    await act(async()=>document.body.dispatchEvent(pointer("pointerup",80,135)));
    await act(async()=>finish());
    expect(cmd).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledOnce();
    expect(active.mock.calls).toEqual([[true],[false]]);
  }finally{
    act(()=>root.unmount());host.remove();vi.useRealTimers();
    Reflect.deleteProperty(globalThis,"React");Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
  }
});

it("zooms gently near center, speeds up, and springs back on pointer cancel", async () => {
  vi.useFakeTimers();
  Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);Reflect.set(globalThis,"React",React);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const command = vi.fn(), stop = vi.fn();
  const pointer = (type: string, y: number) => Object.assign(new Event(type,{bubbles:true,cancelable:true}), {
    pointerId: 1, pointerType: "touch", buttons: 1, clientX: 25, clientY: y,
  });
  try {
    await act(async () => root.render(createElement(CameraPtzPad,{
      joystick:true, roomView:true, speed:4, speeds:[2,4,6,8], presets:[], supportsZoom:true,
      supportsFocus:false, supportsPresetSave:false, onSpeedChange:vi.fn(), onCommand:command, onStop:stop, onRelease:vi.fn(),
    })));
    const rocker = host.querySelector('[aria-label="Zoom rocker"]')!;
    vi.spyOn(rocker,"getBoundingClientRect").mockReturnValue({top:0,height:120} as DOMRect);
    await act(async () => rocker.dispatchEvent(pointer("pointerdown", 49)));
    expect(command.mock.calls[0]?.slice(0,2)).toEqual(["ptz_zoom",{direction:"in",speed:2}]);
    await act(async () => rocker.dispatchEvent(pointer("pointermove", 5)));
    await act(async () => vi.advanceTimersByTime(200));
    expect(command.mock.calls.at(-1)?.slice(0,2)).toEqual(["ptz_zoom",{direction:"in",speed:8}]);
    await act(async () => document.body.dispatchEvent(pointer("pointercancel", 5)));
    expect(rocker.getAttribute("aria-valuenow")).toBe("0");
    expect(stop).toHaveBeenCalledTimes(1);
    const count = command.mock.calls.length;
    await act(async () => vi.advanceTimersByTime(1000));
    expect(command).toHaveBeenCalledTimes(count);
    expect(host.querySelector('input[type="range"]')?.getAttribute("aria-valuetext")).toBe("4");
  } finally {
    act(() => root.unmount()); host.remove(); vi.useRealTimers();
    Reflect.deleteProperty(globalThis,"React"); Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
  }
});


it("uses a bounded proportional speed curve and has no vibration fallback", () => {
  expect(joystickSpeed(0,24)).toBe(0);
  expect(joystickSpeed(0.1,24)).toBe(2);
  expect(joystickSpeed(0.5,24)).toBeGreaterThan(joystickSpeed(0.1,24));
  expect(joystickSpeed(1,12)).toBe(12);
  expect(joystickSpeed(2,100)).toBe(24);
  expect(joystickSpeed(NaN,12)).toBe(0);
  expect(playPtzHaptic("engage",{})).toBe(false);
  const vibrate = vi.fn().mockReturnValueOnce(true).mockImplementation(() => { throw new Error("No haptic device"); });
  expect(playPtzHaptic("recall",{vibrate})).toBe(true);
  expect(playPtzHaptic("save",{vibrate})).toBe(false);
});

it("sends gentle edge-to-center aiming, with bounded haptics and no queued move after pagehide", async()=> {
  vi.useFakeTimers();
  Reflect.set(globalThis,"IS_REACT_ACT_ENVIRONMENT",true);Reflect.set(globalThis,"React",React);
  const vibration = vi.fn().mockReturnValue(true);
  const original = Object.getOwnPropertyDescriptor(navigator,"vibrate");
  Object.defineProperty(navigator,"vibrate",{value:vibration,configurable:true});
  const host=document.createElement("div");document.body.append(host);
  const root=createRoot(host);
  const stop=vi.fn(), command=vi.fn(), speedChange=vi.fn();
  const pointer=(type:string,x:number,y:number)=>Object.assign(new Event(type,{bubbles:true,cancelable:true}),{
    pointerId:2,pointerType:"touch",buttons:1,clientX:x,clientY:y,
  });
  try{
    await act(async()=>root.render(createElement(CameraPtzPad,{
      joystick:true,roomView:true,fastRoom:true,speed:12,speeds:[4,8,12,24],presets:[],supportsZoom:true,
      supportsFocus:false,supportsPresetSave:false,onSpeedChange:speedChange,onCommand:command,onStop:stop,onRelease:vi.fn(),
    })));
    const stick=host.querySelector('[aria-label^="Pan and tilt joystick"]')!;
    vi.spyOn(stick,"getBoundingClientRect").mockReturnValue({left:0,top:0,width:160,height:160} as DOMRect);
    await act(async()=>stick.dispatchEvent(pointer("pointerdown",96,80)));
    expect(command.mock.calls[0]?.slice(0,2)).toEqual(["ptz_move",{direction:"right",speed:1}]);
    expect(vibration).toHaveBeenCalledTimes(1);
    await act(async()=>stick.dispatchEvent(pointer("pointermove",133,80)));
    expect(command).toHaveBeenCalledTimes(1);
    await act(async()=>vi.advanceTimersByTime(100));
    expect(command.mock.calls.at(-1)?.slice(0,2)).toEqual(["ptz_move",{direction:"right",speed:12}]);
    expect(vibration).toHaveBeenCalledTimes(1);

    await act(async()=>stick.dispatchEvent(pointer("pointermove",80,80)));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(vibration).toHaveBeenCalledTimes(2);
    await act(async()=>stick.dispatchEvent(pointer("pointermove",23,80)));
    expect(command.mock.calls.at(-1)?.slice(0,2)).toEqual(["ptz_move",{direction:"left",speed:12}]);
    expect(vibration).toHaveBeenCalledTimes(3);
    await act(async()=>window.dispatchEvent(new Event("pagehide")));
    expect(stop).toHaveBeenCalledTimes(2);
    expect(vibration).toHaveBeenCalledTimes(3);
    const count=command.mock.calls.length;
    await act(async()=>vi.advanceTimersByTime(1000));
    expect(command).toHaveBeenCalledTimes(count);

    const stopButton=Array.from(host.querySelectorAll("button")).find(button=>button.textContent?.trim()==="Stop")!;
    await act(async()=>stopButton.click());
    expect(stop).toHaveBeenCalledTimes(3);
    expect(vibration).toHaveBeenCalledTimes(4);
  }finally{
    act(()=>root.unmount());host.remove();vi.useRealTimers();
    if (original) Object.defineProperty(navigator,"vibrate",original);
    else Reflect.deleteProperty(navigator,"vibrate");
    Reflect.deleteProperty(globalThis,"React");Reflect.deleteProperty(globalThis,"IS_REACT_ACT_ENVIRONMENT");
  }
});
