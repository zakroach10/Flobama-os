import type { StaffCameraSource } from "@/lib/cameras/types";

export const CAMERA_ALIAS_SLOT = -1;
export const ROOM_PRESET_SLOT_PATTERN = /^(?:0|[1-9]\d?)(?![\s\S])/;

type Label = { source_key: string; slot: number; label: string };

export function applyCameraLabels(cameras: StaffCameraSource[], labels: Label[]): StaffCameraSource[] {
  const bySource = new Map<string, Label[]>();
  for (const label of labels) {
    const list = bySource.get(label.source_key) ?? [];
    list.push(label);
    bySource.set(label.source_key, list);
  }
  return cameras.map((camera) => {
    const labels = bySource.get(camera.sourceKey);
    if (!labels?.length) return camera;
    const title = labels.find((label) => label.slot === CAMERA_ALIAS_SLOT)?.label;
    return {
      ...camera,
      ...(title ? { title, reportedTitle: camera.title } : {}),
      roomPresets: labels.filter((label) => label.slot >= 0)
        .sort((left, right) => left.slot - right.slot)
        .map(({ slot, label }) => ({ id: String(slot), label })),
    };
  });
}
