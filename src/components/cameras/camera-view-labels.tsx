"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setCameraViewLabelAction } from "@/actions/cameras";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CAMERA_ALIAS_SLOT, ROOM_PRESET_SLOT_PATTERN } from "@/lib/cameras/view-labels";
import type { StaffCameraSource } from "@/lib/cameras/types";

export function CameraViewLabels({ camera }: { camera: StaffCameraSource }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(camera.reportedTitle ? camera.title : "");
  const [slot, setSlot] = useState("");
  const [presetName, setPresetName] = useState("");
  const allowPresets = camera.protocol === "ndi_ptz" && !camera.isProgramOutput && !camera.isSimulated;

  function save(slot: number, label: string, onSuccess?: () => void) {
    startTransition(async () => {
      const result = await setCameraViewLabelAction({ cameraId: camera.id, slot, label });
      if (!result.ok) { toast.error(result.message); return; }
      toast.success(result.message);
      onSuccess?.();
      router.refresh();
    });
  }

  return (
    <section className="space-y-5">
      <div>
        <h2 className="font-semibold">Customize {camera.title}</h2>
        <p className="break-words text-xs text-muted-foreground">
          Hardware source: {camera.reportedTitle ?? camera.title}
          {camera.connectionTarget ? ` · ${camera.connectionTarget}` : ""}
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        save(CAMERA_ALIAS_SLOT, name);
      }}>
        <div className="grid min-w-44 flex-1 gap-2">
          <Label htmlFor="camera-view-display-name">FloBama display name</Label>
          <Input id="camera-view-display-name" value={name} maxLength={64}
            placeholder={camera.reportedTitle ?? camera.title} onChange={(event) => setName(event.target.value)} />
        </div>
        <Button size="sm" type="submit" disabled={pending || !name.trim()}>Save name</Button>
        {camera.reportedTitle ? (
          <Button size="sm" type="button" variant="outline" disabled={pending}
            onClick={() => save(CAMERA_ALIAS_SLOT, "", () => setName(""))}>Use original name</Button>
        ) : null}
      </form>
      {allowPresets ? (
        <div className="space-y-3">
          <div>
            <h3 className="font-medium">Named PTZ presets</h3>
            <p className="text-sm text-muted-foreground">
              Link a slot you already saved on this camera. FloBama OS recalls it, but never writes to or erases a camera slot.
            </p>
            {!camera.capabilities.roomPresetRecall ? (
              <p className="text-xs text-muted-foreground">Recall buttons require a compatible Mac Camera connector.</p>
            ) : null}
          </div>
          {(camera.roomPresets?.length ?? 0) > 0 ? (
            <ul className="grid gap-2">
              {camera.roomPresets?.map((preset) => (
                <li key={preset.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
                  <span className="mr-auto break-words text-sm">{preset.label} <span className="text-muted-foreground">· Slot {preset.id}</span></span>
                  <Button type="button" size="sm" variant="outline" disabled={pending}
                    onClick={() => { setSlot(preset.id); setPresetName(preset.label); }}>Edit label</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={pending}
                    onClick={() => save(Number(preset.id), "", () => {
                      if (slot === preset.id) { setSlot(""); setPresetName(""); }
                    })}>Unlink</Button>
                </li>
              ))}
            </ul>
          ) : null}
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (!ROOM_PRESET_SLOT_PATTERN.test(slot) || !presetName.trim()) return;
            save(Number(slot), presetName, () => { setSlot(""); setPresetName(""); });
          }}>
            <div className="grid w-24 gap-2">
              <Label htmlFor="camera-view-preset-slot">Slot (0–99)</Label>
              <Input id="camera-view-preset-slot" value={slot} onChange={(event) => setSlot(event.target.value)}
                inputMode="numeric" maxLength={2} required />
            </div>
            <div className="grid min-w-40 flex-1 gap-2">
              <Label htmlFor="camera-view-preset-name">Preset name</Label>
              <Input id="camera-view-preset-name" placeholder="e.g. Wide stage" value={presetName}
                onChange={(event) => setPresetName(event.target.value)} maxLength={64} required />
            </div>
            <Button size="sm" type="submit" disabled={pending || !ROOM_PRESET_SLOT_PATTERN.test(slot) || !presetName.trim()}>Save preset label</Button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
