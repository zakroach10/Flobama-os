import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const route = readFileSync("src/app/api/agent/v1/cameras/room-motion/route.ts","utf8");
const worker = readFileSync("clients/mac-camera-connector/index.mjs","utf8");
it("limits the fast path to the paired enabled device, pilot, live viewer and that viewer's recent commands",()=>{
  for (const requirement of [
    "authenticateCameraDevice(token)", "roomViewHostEnabled(", "!device.remote_control_enabled",
    '.eq("device_id",device.id).eq("venue_id",device.venue_id)', '.eq("mode","webrtc").eq("status","active")',
    'issued_by: viewer.requester_user_id', '.gte("issued_at",viewer.created_at)',
  ]) expect(route).toContain(requirement);
});
it("polls independently, stops on errors, and never replays opted-in movement from the status sync",()=>{
  expect(worker).toContain("motionInFlight");
  expect(worker).toContain('if (roomSource && ["ptz_move", "ptz_zoom", "ptz_stop"].includes(command.kind)) continue');
  expect(worker).toContain("setInterval(() => void pollRoomMotion(), ROOM_CONTROL_POLL_MS)");
  expect(worker).toContain('void worker.issue({kind:"ptz_stop"})');
});
