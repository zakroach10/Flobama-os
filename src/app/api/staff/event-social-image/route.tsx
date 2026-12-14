import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getStaffContext } from "@/lib/auth/staff";
import { hasMenu } from "@/lib/auth/menus";
import { formatSocialStartLabel } from "@/lib/events/facebook-copy";
import { EventSocialOgGraphic } from "@/lib/events/social-graphic";
import {
  decodeFrameJpeg,
  isSocialImageSize,
  isSupabaseStorageUrl,
  sniffImageMime,
  SOCIAL_IMAGE_SIZES,
  socialImageFileName,
  type SocialImageSizeId,
} from "@/lib/events/social-image";
import { getPublicSupabaseEnv } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_VISUALIZER_BYTES = 8_000_000;

const bodySchema = z.object({
  size: z.string(),
  title: z.string().max(200).optional().nullable(),
  where: z.string().max(240).optional().nullable(),
  hosts: z.string().max(400).optional().nullable(),
  startsAt: z.string().max(80).optional().nullable(),
  startDate: z.string().max(40).optional().nullable(),
  startTime: z.string().max(20).optional().nullable(),
  timeZone: z.string().max(80).optional().nullable(),
  sceneId: z.string().uuid().optional().nullable(),
  frameJpeg: z.string().max(1_400_000).optional().nullable(),
  includeDetails: z.boolean().optional(),
});

export async function POST(request: Request) {
  const context = await getStaffContext();
  if (context.status !== "ok") {
    return NextResponse.json({ message: "Sign in required." }, { status: 401 });
  }
  if (!hasMenu(context.menus, "programming")) {
    return NextResponse.json({ message: "Programming access is required." }, { status: 403 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ message: "Invalid request." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success || !isSocialImageSize(parsed.data.size)) {
    return NextResponse.json({ message: "Choose a square, story, or Facebook Event cover." }, { status: 400 });
  }

  const size: SocialImageSizeId = parsed.data.size;
  const includeDetails = size === "cover" ? parsed.data.includeDetails === true : true;
  const whenLabel = formatSocialStartLabel({
    startsAt: parsed.data.startsAt,
    startDate: parsed.data.startDate,
    startTime: parsed.data.startTime,
    timeZone: parsed.data.timeZone,
  });
  const title = parsed.data.title?.trim() ?? "";
  const whereLabel = parsed.data.where?.trim() || null;
  const hostLabel = parsed.data.hosts?.trim() || null;

  const visual = await loadVisualizer(context.venue.id, parsed.data.sceneId, parsed.data.frameJpeg);
  if (!visual.ok) return NextResponse.json({ message: visual.message }, { status: visual.status });

  const box = SOCIAL_IMAGE_SIZES[size];
  const filename = socialImageFileName(title, size);
  // Literal font paths so the Vercel file trace does not pull in the whole repo.
  const [regular, bold] = await Promise.all([
    readFile(join(process.cwd(), "public/fonts/Roboto-Regular.ttf")),
    readFile(join(process.cwd(), "public/fonts/Roboto-Bold.ttf")),
  ]);

  return new ImageResponse(
    (
      <EventSocialOgGraphic
        size={size}
        title={title}
        whenLabel={whenLabel}
        whereLabel={whereLabel}
        hostLabel={hostLabel}
        visualizerSrc={visual.src}
        includeDetails={includeDetails}
      />
    ),
    {
      width: box.width,
      height: box.height,
      fonts: [
        { name: "Roboto", data: regular, weight: 400, style: "normal" },
        { name: "Roboto", data: bold, weight: 700, style: "normal" },
      ],
      headers: {
        "Content-Type": "image/png",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Social-Filename": filename,
      },
    },
  );
}

async function loadVisualizer(
  venueId: string,
  sceneId: string | null | undefined,
  frameJpeg: string | null | undefined,
): Promise<{ ok: true; src: string | null } | { ok: false; status: number; message: string }> {
  if (!sceneId) return { ok: true, src: null };

  const supabase = await createServerSupabaseClient();
  if (!supabase) return { ok: false, status: 503, message: "Supabase is not configured." };

  const { data: scene, error } = await supabase
    .from("led_wall_scenes")
    .select("id, artist_id, public_url, media_kind, enabled")
    .eq("id", sceneId)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, message: error.message };
  if (!scene || !scene.artist_id || !scene.enabled) {
    return { ok: false, status: 404, message: "That visualizer is not on file for this venue." };
  }

  if (scene.media_kind === "video") {
    const frame = decodeFrameJpeg(frameJpeg);
    if (!frame) {
      return {
        ok: false,
        status: 422,
        message: "Could not read a still from this video visualizer. Try an image visualizer, or create the card without it.",
      };
    }
    return { ok: true, src: `data:image/jpeg;base64,${frame.toString("base64")}` };
  }

  if (scene.media_kind !== "image" || !scene.public_url) {
    return { ok: false, status: 422, message: "This visualizer is not an image or video the social card can place." };
  }

  const env = getPublicSupabaseEnv();
  if (!env || !isSupabaseStorageUrl(scene.public_url, env.url)) {
    return { ok: false, status: 422, message: "This visualizer file is not in venue storage, so it was left off the card." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(scene.public_url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) {
      return { ok: false, status: 502, message: "The visualizer image could not be loaded." };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_VISUALIZER_BYTES) {
      return { ok: false, status: 422, message: "The visualizer image is too large to place on the card." };
    }
    const mime = sniffImageMime(bytes);
    if (!mime) {
      return {
        ok: false,
        status: 422,
        message: "This visualizer is not a PNG, JPEG, GIF, or WebP. HEIC files need to be saved as PNG or JPEG first.",
      };
    }
    return { ok: true, src: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}` };
  } catch {
    return { ok: false, status: 502, message: "The visualizer image could not be loaded." };
  } finally {
    clearTimeout(timer);
  }
}
