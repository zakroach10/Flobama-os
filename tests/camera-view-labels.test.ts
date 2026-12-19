import { describe, expect, it } from "vitest";
import { CAMERA_ALIAS_SLOT, ROOM_PRESET_SLOT_PATTERN, applyCameraLabels } from "@/lib/cameras/view-labels";
import { defaultCapabilities, normalizeReportedCamera, toStaffCameraSource } from "@/lib/cameras/map";
import { nativeVelocity, roomQueueDisposition } from "../clients/mac-camera-connector/lib/room-ptz.mjs";

describe("FloBama camera aliases and preset links", () => {
  it("can rename a discovered camera without modifying its connection info", () => {
    const raw = normalizeReportedCamera({
      sourceKey: "ndi-85", title: "Unchanged NDI camera", protocol: "ndi_ptz", online: true,
      connectionTarget: "PTZ4K (192.168.1.85)", capabilities: defaultCapabilities({roomView:true, roomPresetRecall:true}),
    }, 0);
    const camera = toStaffCameraSource({ ...raw, id: "camera-id", device_id: "booth" });
    const other = { ...camera, id: "different-camera", sourceKey: "ndi-86", title: "Other camera" };
    const [labeled, untouched] = applyCameraLabels([camera, other], [
      { source_key: "ndi-85", slot: 9, label: "Front" },
      { source_key: "ndi-85", slot: CAMERA_ALIAS_SLOT, label: "Booth Left" },
      { source_key: "ndi-85", slot: 3, label: "Wide" },
    ]);
    expect(labeled).toMatchObject({
      id: camera.id, sourceKey: camera.sourceKey, connectionTarget: camera.connectionTarget,
      title: "Booth Left", reportedTitle: "Unchanged NDI camera",
      capabilities: {roomView: true, roomPresetRecall: true},
      roomPresets: [{ id: "3", label: "Wide" }, { id: "9", label: "Front" }],
    });
    expect(untouched).toBe(other);
    expect(applyCameraLabels([camera], [])[0]).toBe(camera);
    expect(camera.title).toBe("Unchanged NDI camera");
  });

  it("only encodes valid recalled slots and never encodes a store command", () => {
    for (const valid of ["0", "1", "27", "99"]) {
      expect(ROOM_PRESET_SLOT_PATTERN.test(valid)).toBe(true);
      expect(nativeVelocity({kind:"ptz_preset_recall", payload:{presetId: valid}}, "camera")).toBe(`recall ${valid}`);
    }
    for (const invalid of ["-1", "01", "100", "1.1", "9\n", "9\nrecall 2", "", " 3"]) {
      expect(ROOM_PRESET_SLOT_PATTERN.test(invalid)).toBe(false);
      expect(nativeVelocity({kind:"ptz_preset_recall", payload:{presetId: invalid}}, "camera")).toBeNull();
    }
    expect(nativeVelocity({kind:"ptz_preset_recall", payload:{presetId: 3}}, "camera")).toBeNull();
    expect(nativeVelocity({kind:"ptz_preset_save", payload:{presetId: "3"}}, "camera")).toBeNull();
    const recall = {kind:"ptz_preset_recall", payload:{presetId:"3"}, expiresAt: new Date(2500).toISOString()};
    expect(roomQueueDisposition(recall,recall,2499)).toBeNull();
    expect(roomQueueDisposition(recall,recall,2500)).toBe("expired");
  });
});
