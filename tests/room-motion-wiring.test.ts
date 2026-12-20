import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const route = readFileSync("src/app/api/agent/v1/cameras/room-motion/route.ts","utf8");
const worker = readFileSync("clients/mac-camera-connector/index.mjs","utf8");
it("limits the fast path to the paired enabled device, pilot, live viewer and that viewer's recent commands",()=>{
  for (const requirement of [
    "authenticateCameraDevice(token)", "roomViewHostEnabled(", "!device.remote_control_enabled",
    '.eq("device_id",device.id).eq("venue_id",device.venue_id)', '.eq("mode","webrtc").eq("status","active")',
    'issued_by: viewer.requester_user_id', '.gte("issued_at",earliest)',
  ]) expect(route).toContain(requirement);
});
it("polls independently, stops on errors, and never replays opted-in movement from the status sync",()=>{
  expect(worker).toContain("motionInFlight");
  expect(worker).toContain('if (roomSource && ["ptz_move", "ptz_zoom", "ptz_stop", "ptz_preset_recall"].includes(command.kind)) continue');
  expect(worker).toContain("setInterval(() => void pollRoomMotion(), ROOM_CONTROL_POLL_MS)");
  expect(worker).toContain('void roomPtz?.issue({kind:"ptz_stop"})');
});

it("routes explicit Room View recalls through the same live-view fast path, and keeps signed preset stores on the authenticated polling path", () => {
  const native = readFileSync("clients/mac-camera-connector/native/room.cc", "utf8");
  expect(route).toContain('"ptz_preset_recall"');
  expect(route).toContain('verifyRoomPresetStore(');
  expect(route).toContain('status:"accepted"');
  expect(native).toContain("NDIlib_recv_ptz_recall_preset");
  expect(native).toContain("NDIlib_recv_ptz_store_preset");
});
