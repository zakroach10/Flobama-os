import { ledScenePosterStoragePath } from "@/lib/screens/led-poster";

/** Presentation model only. These sources are not physical wall telemetry. */
export const WALL_CUE_BINS = [
  { id: "artists", label: "Artist Visuals" },
  { id: "uploads", label: "Uploads" },
  { id: "obs", label: "OBS Scenes" },
  { id: "tools", label: "Show tools" },
] as const;

export type WallCueBin = typeof WALL_CUE_BINS[number]["id"];

type Scene = {
  id: string; title: string; kind: string; artist_id: string | null;
  media_kind: string | null; obs_scene_name: string | null;
  storage_path: string | null; public_url: string | null;
};

export type WallStudioCue = {
  id: string; title: string; bin: WallCueBin; note: string;
  visual: { kind: "image" | "video"; url: string; posterUrl?: string } | null;
};

export function webWallCue(scene: Scene, venueId: string, canonicalUrl: (path: string) => string): WallStudioCue {
  const kind = scene.media_kind;
  const path = scene.storage_path;
  const url = scene.public_url;
  const owned = Boolean(
    path?.startsWith(`${venueId}/led/`) &&
    !path.split("/").some((piece) => !piece || piece === "." || piece === "..") &&
    url?.startsWith("https://") && url === canonicalUrl(path),
  );
  return {
    id: scene.id,
    title: scene.title,
    bin: scene.kind === "obs" ? "obs" : scene.kind === "media" ? scene.artist_id ? "artists" : "uploads" : "tools",
    note: scene.kind === "obs" ? scene.obs_scene_name || "OBS scene" :
      scene.kind === "trivia" ? "Trivia" : scene.kind === "audience" ? "Audience" :
      kind === "youtube" ? "YouTube" : kind === "video" ? "Video" : kind === "image" ? "Image" : "Wall scene",
    visual: scene.kind === "media" && owned && url && (kind === "image" || kind === "video")
      ? { kind, url, ...(kind === "video" && path ? { posterUrl: canonicalUrl(ledScenePosterStoragePath(path)) } : {}) } : null,
  };
}

type Monitor =
  | { state: "disabled" }
  | { state: "idle" }
  | { state: "configured"; mode: "scene" | "playlist"; id: string | null };

export function wallMonitorPlayback(value: unknown): Monitor | null {
  if (!value || typeof value !== "object") return null;
  const input = value as { disabled?: unknown; mode?: unknown; active?: unknown; error?: unknown };
  if (input.error) return null;
  if (input.disabled === true) return { state: "disabled" };
  if (input.mode === "idle") return { state: "idle" };
  if (input.mode !== "scene" && input.mode !== "playlist") return null;
  const candidate = input.active;
  const id = candidate && typeof candidate === "object" && "id" in candidate &&
    typeof candidate.id === "string" && candidate.id.length <= 80 ? candidate.id : null;
  // Never trust payload URLs for rendering or feed them to a control action.
  return { state: "configured", mode: input.mode, id };
}
