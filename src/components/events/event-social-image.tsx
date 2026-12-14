"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { listEventVisualizersAction } from "@/actions/public-copy";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatSocialStartLabel, type FacebookCopyInput } from "@/lib/events/facebook-copy";
import {
  pickSocialVisualizer,
  SOCIAL_IMAGE_SIZES,
  socialImageFileName,
  type SocialImageSizeId,
} from "@/lib/events/social-image";
import type { ArtistVisualizerRow } from "@/lib/queries/artist-led";

type Preview = {
  size: SocialImageSizeId;
  url: string;
  filename: string;
};

export function EventSocialImage({
  artistIds,
  title,
  source,
}: {
  artistIds: string[];
  title: string;
  source: FacebookCopyInput;
}) {
  const artistKey = artistIds.filter(Boolean).join("|");
  const [loaded, setLoaded] = useState<{
    key: string;
    scenes: ArtistVisualizerRow[];
    note: string | null;
  } | null>(null);
  const [sceneId, setSceneId] = useState("");
  const [creating, setCreating] = useState(false);
  const [includeCoverText, setIncludeCoverText] = useState(false);
  const [renderedCoverText, setRenderedCoverText] = useState(false);
  const [open, setOpen] = useState(false);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const whenLabel = formatSocialStartLabel(source);
  const scenes = loaded?.key === artistKey ? loaded.scenes : [];
  const sceneNote = loaded?.key === artistKey ? loaded.note : null;
  const lookingUp = Boolean(artistKey) && loaded?.key !== artistKey;
  const selected = scenes.find((scene) => scene.sceneId === sceneId) ?? null;

  useEffect(() => {
    if (!artistKey) return;
    let cancelled = false;
    const orderedIds = artistKey.split("|");
    void listEventVisualizersAction(orderedIds).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoaded({ key: artistKey, scenes: [], note: result.message });
        setSceneId("");
        return;
      }
      setLoaded({
        key: artistKey,
        scenes: result.scenes,
        note: result.scenes.length === 0 ? "No LED visualizer is on file for the selected artists." : null,
      });
      setSceneId((current) => {
        if (current && result.scenes.some((scene) => scene.sceneId === current)) return current;
        return pickSocialVisualizer(orderedIds, result.scenes)?.sceneId ?? "";
      });
    });
    return () => {
      cancelled = true;
    };
  }, [artistKey]);

  useEffect(() => {
    return () => {
      for (const preview of previews) URL.revokeObjectURL(preview.url);
    };
  }, [previews]);

  async function createImages(withoutVisualizer = false) {
    setCreating(true);
    try {
      const frameJpeg = !withoutVisualizer && selected?.mediaKind === "video" ? await captureVideoFrame(selected.publicUrl) : null;
      if (!withoutVisualizer && selected?.mediaKind === "video" && !frameJpeg) {
        toast.error("Could not read a still from this video visualizer. The card can still be created without it.");
        setCreating(false);
        return;
      }
      const where = sourceWhere(source);
      const hosts = (source.hosts ?? []).map((host) => host?.trim() ?? "").filter(Boolean);
      const hostLabel = [...new Set(hosts.map((host) => host.toLowerCase()))].map(
        (key) => hosts.find((host) => host.toLowerCase() === key) ?? key,
      );
      const results = await Promise.all(
        (Object.keys(SOCIAL_IMAGE_SIZES) as SocialImageSizeId[]).map(async (size) => {
          const response = await fetch("/api/staff/event-social-image", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              size,
              title,
              where,
              hosts: hostLabel.join(", "),
              startsAt: source.startsAt,
              startDate: source.startDate,
              startTime: source.startTime,
              timeZone: source.timeZone,
              sceneId: withoutVisualizer ? null : selected?.sceneId ?? null,
              frameJpeg,
              includeDetails: size === "cover" && includeCoverText,
            }),
          });
          if (!response.ok) {
            const payload = (await response.json().catch(() => null)) as { message?: string } | null;
            throw new Error(payload?.message || "Could not create the social image.");
          }
          const blob = await response.blob();
          return {
            size,
            url: URL.createObjectURL(blob),
            filename: socialImageFileName(title, size),
          } satisfies Preview;
        }),
      );
      setRenderedCoverText(includeCoverText);
      setPreviews(results);
      setOpen(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the social image.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">Social picture</h3>
        <p className="text-sm text-muted-foreground">
          Builds a square (1080×1080), a story (1080×1920), and a Facebook Event cover (1920×1005) from the
          artist&apos;s LED wall visualizer. The visualizer is shown the same way as on the wall: contained on the dark
          field. The cover keeps that still in the center, because Facebook crops the edges differently on phones and
          on desktop.
        </p>
      </div>
      <p className="text-sm">
        {whenLabel ? (
          <>
            Square and story start time: <span className="font-medium">{whenLabel}</span>
          </>
        ) : (
          <span className="text-muted-foreground">No start date or time yet, so square and story leave that line off.</span>
        )}
      </p>
      {scenes.length > 0 ? (
        <div className="space-y-2">
          <Label htmlFor="social-visualizer">Visualizer</Label>
          <select
            id="social-visualizer"
            className="h-11 min-h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
            value={sceneId}
            onChange={(event) => setSceneId(event.target.value)}
          >
            <option value="">No visualizer — title card only</option>
            {scenes.map((scene) => (
              <option key={scene.sceneId} value={scene.sceneId}>
                {scene.artistName} — {scene.title}
                {scene.isDefault ? " (default)" : ""} · {scene.mediaKind === "video" ? "video" : "image"}
              </option>
            ))}
          </select>
          {selected?.mediaKind === "image" ? (
            <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-xl bg-[#100e0c]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selected.publicUrl} alt="" className="max-h-full max-w-full object-contain" />
            </div>
          ) : null}
          {selected?.mediaKind === "video" ? (
            <p className="text-xs text-muted-foreground">
              Video loops use one still frame from the file. If the browser cannot read it, create the card without the
              visualizer.
            </p>
          ) : null}
        </div>
      ) : lookingUp ? (
        <p className="text-sm text-muted-foreground">Looking up LED visualizers…</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {sceneNote ?? "Attach an artist with an LED visualizer to place their logo or loop on the picture."}
        </p>
      )}
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <Checkbox
          className="mt-0.5"
          checked={includeCoverText}
          onCheckedChange={(checked) => setIncludeCoverText(checked === true)}
        />
        <span>
          Include title and date on the Facebook Event cover
          <span className="mt-1 block text-xs text-muted-foreground">
            Off by default. Facebook already prints the event name and date under the cover. Square and story pictures
            still include them.
          </span>
        </span>
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" disabled={creating} onClick={() => void createImages(false)}>
          {creating ? "Creating…" : "Create social image"}
        </Button>
        {selected ? (
          <Button type="button" variant="outline" disabled={creating} onClick={() => void createImages(true)}>
            Create without visualizer
          </Button>
        ) : null}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Social images</DialogTitle>
            <DialogDescription>
              {whenLabel
                ? `Square and story use ${whenLabel}.`
                : "The event has no start date or time, so square and story leave that line off."}{" "}
              {renderedCoverText
                ? "The event cover includes the title and date."
                : "The event cover is the visualizer only."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {previews.map((preview) => (
              <div key={preview.size} className={preview.size === "cover" ? "space-y-2 sm:col-span-2" : "space-y-2"}>
                <p className="text-sm font-medium">
                  {SOCIAL_IMAGE_SIZES[preview.size].label} · {SOCIAL_IMAGE_SIZES[preview.size].width}×
                  {SOCIAL_IMAGE_SIZES[preview.size].height}
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={preview.url} alt="" className="max-h-80 w-full rounded-lg bg-[#100e0c] object-contain" />
                <Button type="button" variant="outline" onClick={() => downloadPreview(preview)}>
                  Download {SOCIAL_IMAGE_SIZES[preview.size].label.toLowerCase()}
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function sourceWhere(source: FacebookCopyInput): string {
  const venue = source.venueName?.trim() ?? "";
  const location = source.locationLabel?.trim() ?? "";
  if (venue && location && venue.toLowerCase() !== location.toLowerCase()) return `${venue} · ${location}`;
  return location || venue;
}

function downloadPreview(preview: Preview) {
  const anchor = document.createElement("a");
  anchor.href = preview.url;
  anchor.download = preview.filename;
  anchor.click();
}

function captureVideoFrame(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 8000);
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onerror = () => finish(null);
    video.onloadeddata = () => {
      const draw = () => {
        const width = video.videoWidth || 0;
        const height = video.videoHeight || 0;
        if (!width || !height) {
          finish(null);
          return;
        }
        const scale = Math.min(1, 1280 / Math.max(width, height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          finish(null);
          return;
        }
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        try {
          finish(canvas.toDataURL("image/jpeg", 0.82));
        } catch {
          finish(null);
        }
      };
      if (video.duration > 0.2) {
        video.onseeked = draw;
        try {
          video.currentTime = Math.min(0.15, video.duration / 2);
        } catch {
          draw();
        }
        return;
      }
      draw();
    };
    video.src = url;
  });
}
