import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { getServiceRoleKey } from "@/lib/env";

export const ROOM_PRESET_STORE_TTL_MS = 4_000;
export const ROOM_PRESET_RECEIPT_TTL_MS = 8_000;
export function roomPresetStoreVersionSupported(version: string | null) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!parts) return false;
  const major = Number(parts[1]), minor = Number(parts[2]), patch = Number(parts[3]);
  return major > 1 || (major === 1 && (minor > 4 || (minor === 4 && patch >= 6)));
}

const requestFields = {
  slot: z.number().int().min(0).max(99),
  label: z.string().trim().min(1).max(64),
  confirmOverwrite: z.literal(true),
};
export const roomPresetStoreSchema = z.object({
  cameraId: z.string().uuid(), sessionId: z.string().uuid(), ...requestFields,
});
const payloadSchema = z.object({
  roomSessionId: z.string().uuid(), sourceKey: z.string().min(1).max(200),
  ...requestFields, proof: z.string().regex(/^[a-f0-9]{64}$/),
});

type Target = {
  id: string; venueId: string; cameraId: string; deviceId: string;
  userId: string; expiresAt: string;
};
type Slot = Omit<z.infer<typeof payloadSchema>, "proof">;

// Legacy camera queue rows can be inserted by staff clients. Only an authorized
// server action can produce this command-specific proof; it is not a bearer token.
function makeProof(key: string, target: Target, slot: Slot) {
  return createHmac("sha256", key).update(JSON.stringify([
    "flobama:room-preset-store:v1", target.id, target.venueId, target.cameraId,
    target.deviceId, target.userId, Date.parse(target.expiresAt), slot.roomSessionId,
    slot.sourceKey, slot.slot, slot.label, slot.confirmOverwrite,
  ])).digest("hex");
}

export function signRoomPresetStore(target: Target, slot: Slot, key = getServiceRoleKey()) {
  return key ? { ...slot, proof: makeProof(key, target, slot) } : null;
}

export function verifyRoomPresetStore(target: Target, payload: Json, key = getServiceRoleKey()) {
  const parsed = payloadSchema.safeParse(payload);
  if (!key || !parsed.success || !Number.isFinite(Date.parse(target.expiresAt))) return null;
  const { proof, ...slot } = parsed.data;
  return timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(makeProof(key, target, slot), "hex")) ? slot : null;
}
