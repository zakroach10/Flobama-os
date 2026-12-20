import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { roomPresetStoreSchema, roomPresetStoreVersionSupported, signRoomPresetStore, verifyRoomPresetStore } from "@/lib/cameras/room-preset-store";
import { createRoomPtzWorker, nativeVelocity } from "../clients/mac-camera-connector/lib/room-ptz.mjs";

vi.mock("server-only", () => ({}));

const target = {
  id:"command", venueId:"venue", cameraId:"camera", deviceId:"device", userId:"user",
  expiresAt: new Date().toISOString(),
};
const request = {
  cameraId:"123e4567-e89b-42d3-a456-426614174000",
  sessionId:"123e4567-e89b-42d3-a456-426614174001",
  slot:12, label:"Wide stage", confirmOverwrite:true,
} as const;
const slot = {
  roomSessionId:request.sessionId, sourceKey:"room-cam", slot:12, label:"Wide stage", confirmOverwrite:true,
} as const;
const secret = "unit test workspace key";

describe("signed physical-camera preset store", () => {
  it("checks confirmation on every valid numbered slot and requires a real label", () => {
    expect(roomPresetStoreSchema.safeParse(request).success).toBe(true);
    for (const invalid of [{slot:-1},{slot:100},{slot:0.5},{label:" "},{confirmOverwrite:false},{confirmOverwrite:undefined}]) {
      expect(roomPresetStoreSchema.safeParse({...request,...invalid}).success).toBe(false);
    }
    expect(roomPresetStoreSchema.safeParse({...request,slot:99}).success).toBe(true);
    expect(roomPresetStoreSchema.safeParse({...request,slot:0}).success).toBe(true);
  });
  it("rejects an old booth worker, not an updated version", () => {
    expect(roomPresetStoreVersionSupported("1.4.5")).toBe(false);
    expect(roomPresetStoreVersionSupported("1.4.6")).toBe(true);
    expect(roomPresetStoreVersionSupported("1.4.10")).toBe(true);
    expect(roomPresetStoreVersionSupported("1.5.0")).toBe(true);
  });
  it("authenticates the exact row, camera, session, slot, label, owner, venue and brief expiry", () => {
    const signed = signRoomPresetStore(target,slot,secret)!;
    expect(verifyRoomPresetStore(target,signed,secret)).toEqual(slot);
    expect(verifyRoomPresetStore(target,signed,"different")).toBeNull();
    expect(verifyRoomPresetStore(target,{...signed,proof:"0".repeat(64)},secret)).toBeNull();
    expect(verifyRoomPresetStore(target,{...signed,slot:7},secret)).toBeNull();
    expect(verifyRoomPresetStore(target,{...signed,label:"Other shot"},secret)).toBeNull();
    expect(verifyRoomPresetStore(target,{...signed,sourceKey:"other"},secret)).toBeNull();
    expect(verifyRoomPresetStore(target,{...signed,roomSessionId:request.cameraId},secret)).toBeNull();
    for (const attr of ["id","venueId","cameraId","deviceId","userId","expiresAt"]) {
      expect(verifyRoomPresetStore({...target,[attr]:"other"},signed,secret)).toBeNull();
    }
  });
});

describe("native PTZ store worker", () => {
  it("never synthesizes a store without a valid slot and explicit confirmation", () => {
    expect(nativeVelocity({kind:"ptz_preset_save",payload:{slot:12,confirmOverwrite:true}},"test")).toBe("store 12");
    expect(nativeVelocity({kind:"ptz_preset_save",payload:{slot:12}},"test")).toBeNull();
    expect(nativeVelocity({kind:"ptz_preset_save",payload:{slot:100,confirmOverwrite:true}},"test")).toBeNull();
  });

  it("requires the local switch and native store receipt rather than a normal motion acknowledgement", async () => {
    const child = Object.assign(new EventEmitter(), { stdin:new PassThrough(), stdout:new PassThrough(),
      exitCode:0, signalCode:null, kill:vi.fn() });
    let enabled = false;
    const received: string[] = [];
    child.stdin.on("data", value => { received.push(value.toString()); });
    const worker = createRoomPtzWorker({ nativePath:"stub", exactSource:"test",
      canMove:()=>true, canStore:()=>enabled, spawnChild:()=>child });
    const store = { kind:"ptz_preset_save", payload:{slot:12,confirmOverwrite:true} };
    try {
      child.stdout.write("ready\n");
      expect(await worker.issue(store)).toMatchObject({ok:false});
      expect(received).toEqual([]);
      enabled = true;
      const rejected = worker.issue(store);
      child.stdout.write("moving\n");
      expect(await rejected).toMatchObject({ok:false});
      const accepted = worker.issue(store);
      child.stdout.write("stored\n");
      expect(await accepted).toEqual({ok:true});
      expect(received).toEqual(["store 12\n","store 12\n"]);
    } finally { worker.close(); }
  });
});
