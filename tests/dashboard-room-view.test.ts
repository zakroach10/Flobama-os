import { describe, expect, it } from "vitest";
import { dashboardRoomSources } from "@/lib/cameras/dashboard-room-view";

const readyDevice = { id: "ready", online: true, revokedAt: null, statusDetail: "Room View ready · Mac" };
const camera = {
  id: "camera", title: "Main stage", deviceId: readyDevice.id, online: true,
  protocol: "ndi_ptz", isProgramOutput: false, isSimulated: false, capabilities: { roomView: true },
} as const;

describe("Dashboard Room View source selection", () => {
  it("returns only the FloBama OS display label and ID for the ready device", () => {
    expect(dashboardRoomSources([camera], [readyDevice])).toEqual([{ id: "camera", title: "Main stage" }]);
  });

  it("excludes physical sources not actively paired and opted into live Room View", () => {
    expect(dashboardRoomSources([
      { ...camera, deviceId: "other" },
      { ...camera, online: false },
      { ...camera, capabilities: {} },
      { ...camera, isProgramOutput: true },
      { ...camera, isSimulated: true },
      { ...camera, protocol: "visca_tcp" },
    ], [readyDevice])).toEqual([]);
    expect(dashboardRoomSources([camera], [{ ...readyDevice, online: false }])).toEqual([]);
    expect(dashboardRoomSources([camera], [{ ...readyDevice, revokedAt: "today" }])).toEqual([]);
    expect(dashboardRoomSources([camera], [{ ...readyDevice, statusDetail: "Mac Camera connected" }])).toEqual([]);
  });
});
