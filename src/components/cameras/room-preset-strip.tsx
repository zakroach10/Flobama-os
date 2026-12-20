"use client";

import { useEffect, useRef, useState } from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { playPtzHaptic } from "@/lib/cameras/ptz-haptics";
import { ROOM_PRESET_SLOT_PATTERN } from "@/lib/cameras/view-labels";

type Preset = { id: string; label: string };
type SaveResult = { ok: boolean; message: string; commandId?: string };
type StoreStatus = { ok: boolean; message: string; presetStatus?: "pending" | "saved" | "failed" };

export function RoomPresetStrip({ presets, disabled, canSave, saveUnavailable, onRecall, startSave, checkSave, onSaved }: {
  presets: Preset[];
  disabled: boolean;
  canSave: boolean;
  saveUnavailable: string | null;
  onRecall: (id: string) => void;
  startSave: (slot: number, label: string) => Promise<SaveResult>;
  checkSave: (commandId: string) => Promise<StoreStatus>;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [slot, setSlot] = useState("");
  const [label, setLabel] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [commandId, setCommandId] = useState<string | null>(null);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const known = presets.find(preset => preset.id === slot);

  async function waitForSave(id: string) {
    for (let attempt = 0; attempt < 25; attempt++) {
      if (!alive.current) return;
      const result = await checkSave(id);
      if (!alive.current) return;
      if (result.presetStatus === "saved") {
        setCommandId(null);
        setOpen(false);
        setLabel("");
        setSlot("");
        setConfirmed(false);
        onSaved();
        return;
      }
      if (result.presetStatus === "failed") {
        setCommandId(null);
        setMessage(result.message);
        return;
      }
      if (!result.ok && result.presetStatus !== "pending") {
        setMessage(result.message);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    setMessage("The booth hasn’t confirmed the save yet. Check again before trying a new save.");
  }

  async function submit() {
    if (working) return;
    setWorking(true);
    setMessage("");
    try {
      if (commandId) { await waitForSave(commandId); return; }
      if (saveUnavailable || disabled || !ROOM_PRESET_SLOT_PATTERN.test(slot) || !label.trim() || !confirmed) return;
      playPtzHaptic("save");
      const result = await startSave(Number(slot), label.trim());
      if (!alive.current) return;
      if (!result.ok || !result.commandId) { setMessage(result.message); return; }
      setCommandId(result.commandId);
      await waitForSave(result.commandId);
    } catch {
      if (alive.current) setMessage("Couldn’t verify the save. Check again before trying the same slot.");
    } finally {
      if (alive.current) setWorking(false);
    }
  }

  if (!presets.length && !canSave) return null;

  return (
    <section aria-label="Room Cam presets" className="flo-room-presets shrink-0">
      <div className="flo-room-preset-list flex items-center gap-1.5 overflow-x-auto">
        {presets.length ? presets.map((preset) => (
          <Button key={preset.id} type="button" variant="outline" size="sm"
            className="min-h-10 max-w-44 shrink-0 px-2.5"
            disabled={disabled || working} onClick={() => { playPtzHaptic("recall"); onRecall(preset.id); }} title={preset.label}>
            <span className="truncate">{preset.label}</span>
          </Button>
        )) : <span className="truncate text-xs text-muted-foreground">No saved shots</span>}
      </div>
      {canSave && <Dialog open={open} onOpenChange={next => {
        if (working) return;
        if (next) { setConfirmed(false); setMessage(""); }
        setOpen(next);
      }}>
        <DialogTrigger render={<Button type="button" size="sm" variant="outline" aria-label="Save preset" className="min-h-10 shrink-0" />}>
          <PlusIcon aria-hidden="true" className="size-4" /> Save
        </DialogTrigger>
        <DialogContent className="max-h-[80dvh] overflow-y-auto">
          <DialogTitle>Save the current shot</DialogTitle>
          <DialogDescription>
            This stores the camera’s current pan, tilt, and zoom, then adds its name to Room Cam.
          </DialogDescription>
          {saveUnavailable && !commandId ? <p className="text-sm text-muted-foreground">{saveUnavailable}</p> : (
            <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
              <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] gap-2">
                <label className="grid gap-1 text-sm font-medium">Slot (0–99)
                  <Input required inputMode="numeric" maxLength={2} value={slot} disabled={working || Boolean(commandId)}
                    onChange={event => { setSlot(event.target.value); setConfirmed(false); }} />
                </label>
                <label className="grid gap-1 text-sm font-medium">Shot name
                  <Input required maxLength={64} value={label} disabled={working || Boolean(commandId)}
                    placeholder="Wide stage" onChange={event => setLabel(event.target.value)} />
                </label>
              </div>
              {!commandId && <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
                <span>{known ? `Replace “${known.label}” in slot ${slot}.` : "I’ve checked this slot. Saving will replace any shot already in it."}</span>
              </label>}
              <Button type="submit" disabled={working || (!commandId && (disabled || !confirmed || !ROOM_PRESET_SLOT_PATTERN.test(slot) || !label.trim()))}>
                {working ? "Waiting for the booth…" : commandId ? "Check save" : "Save current framing"}
              </Button>
            </form>
          )}
          {message && <p role="status" className="text-sm">{message}</p>}
        </DialogContent>
      </Dialog>}
    </section>
  );
}
