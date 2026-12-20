import { describe, expect, it } from "vitest";
import { projectZoomRocker, zoomRockerMotion } from "@/lib/cameras/zoom-rocker";

describe("spring-return zoom rocker", () => {
  it("ignores the center, clamps the throw and rejects invalid geometry", () => {
    expect(projectZoomRocker(6,50)).toBe(0);
    expect(projectZoomRocker(-80,50)).toBe(-100);
    expect(projectZoomRocker(80,50)).toBe(100);
    expect(projectZoomRocker(12,0)).toBe(0);
    expect(projectZoomRocker(NaN,30)).toBe(0);
  });
  it("maps direction and differential pressure onto supported speed levels", () => {
    expect(zoomRockerMotion(0,[2,5,8])).toBeNull();
    expect(zoomRockerMotion(22,[8,2,5])).toEqual({direction:"in",speed:2});
    expect(zoomRockerMotion(-60,[2,5,8])).toEqual({direction:"out",speed:5});
    expect(zoomRockerMotion(100,[2,5,8])).toEqual({direction:"in",speed:8});
    expect(zoomRockerMotion(100,[])).toBeNull();
  });
});
