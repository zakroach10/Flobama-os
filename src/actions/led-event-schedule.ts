"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getStaffContext } from "@/lib/auth/staff";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { upsertMediaContentHash } from "@/lib/display-devices/hashes";
import { isLedScheduleWeek } from "@/lib/screens/led-event-schedule";
import { canCreateLedEventSchedule, ledScheduleSceneId, loadLedEventSchedule } from "@/lib/screens/led-event-schedule-data";
import { renderLedEventScheduleImage } from "@/lib/screens/led-event-schedule-image";
import { formatVenueDate, formatVenueTime } from "@/lib/timezone";

const unavailable = { ok: false, message: "The published event schedule could not be loaded. Try again." } as const;
const denied = { ok: false, message: "LED Wall setup access is required." } as const;

export async function prepareLedEventScheduleAction(week: unknown) {
  const context = await getStaffContext();
  if (!canCreateLedEventSchedule(context)) return denied;
  if (!isLedScheduleWeek(week)) return unavailable;
  try {
    const { rangeLabel, revision, pages, eventCount } = await loadLedEventSchedule(context, week);
    if (eventCount === 0) return { ok: false, message: "No public events are published for that week." } as const;
    return { ok: true, rangeLabel, revision, pageCount: pages.length, eventCount } as const;
  } catch {
    return unavailable;
  }
}

export async function addLedEventScheduleAction(week: unknown, revision: unknown) {
  const context = await getStaffContext();
  if (!canCreateLedEventSchedule(context)) return denied;
  if (!isLedScheduleWeek(week) || typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)) {
    return { ok: false, message: "Preview the schedule before adding it." } as const;
  }
  const db = await createServerSupabaseClient();
  if (!db) return unavailable;

  const now = new Date();
  const schedule = await loadLedEventSchedule(context, week, now).catch(() => null);
  if (!schedule) return unavailable;
  if (schedule.revision !== revision) {
    return { ok: false, refreshPreview: true, message: "The schedule changed. Refresh the preview, then try again." } as const;
  }
  if (!schedule.eventCount) return { ok: false, message: "No public events are published for that week." } as const;

  const venueId = context.venue.id;
  const slides = schedule.pages.map((_, index) => {
    const id = ledScheduleSceneId(revision, index + 1);
    return { id, index, storagePath: `${venueId}/led/${id}.png` };
  });
  const { data: existing, error: existingError } = await db.from("led_wall_scenes")
    .select("id, storage_path, kind, media_kind, enabled")
    .eq("venue_id", venueId)
    .in("id", slides.map((slide) => slide.id));
  if (existingError) return { ok: false, message: "Wall slides are unavailable. Try again." } as const;
  const existingById = new Map(existing.map((scene) => [scene.id, scene]));
  if (slides.some((slide) => {
    const scene = existingById.get(slide.id);
    return scene && (scene.kind !== "media" || scene.media_kind !== "image" || scene.storage_path !== slide.storagePath);
  })) return { ok: false, message: "A saved wall slide doesn’t match this schedule. Review it in Manage scenes." } as const;
  // Don't overwrite or re-enable a slide that a staff member has already saved.
  const pending = slides.filter((slide) => !existingById.has(slide.id));
  let disabled = existing.filter((scene) => !scene.enabled).length;
  let added = 0;

  if (pending.length) {
    const { data: last, error } = await db.from("led_wall_scenes")
      .select("sort_order").eq("venue_id", venueId).order("sort_order", { ascending: false }).limit(1).maybeSingle();
    if (error) return { ok: false, message: "Couldn’t read the wall slide order. Try again." } as const;
    const slot = (last?.sort_order ?? -1) + 1;
    const storage = db.storage.from("screen-ads");
    const savedAt = `${formatVenueDate(now.toISOString(), context.venue.timezone)} ${formatVenueTime(now.toISOString(), context.venue.timezone)}`;
    for (const slide of pending) {
      try {
        const response = await renderLedEventScheduleImage(schedule, slide.index);
        const bytes = Buffer.from(await response.arrayBuffer());
        const uploadResult = await storage.upload(slide.storagePath, bytes, {
          contentType: "image/png", cacheControl: "86400", upsert: false,
        });
        if (uploadResult.error) {
          // Retry may find a file another request just saved. Check this exact
          // object, never overwrite it or delete it while a save can be in flight.
          const result = await storage.exists(slide.storagePath);
          if (result.error || !result.data) break;
        }
        const counter = slides.length > 1 ? ` · ${slide.index + 1}/${slides.length}` : "";
        const { data: created, error: insertError } = await db.from("led_wall_scenes")
          .upsert({
            id: slide.id,
            venue_id: venueId,
            title: `Event Schedule · ${schedule.rangeLabel}${counter} · Saved ${savedAt}`,
            kind: "media",
            media_kind: "image",
            storage_path: slide.storagePath,
            public_url: storage.getPublicUrl(slide.storagePath).data.publicUrl,
            sort_order: slot + slide.index,
            enabled: true,
          }, { onConflict: "id", ignoreDuplicates: true })
          .select("id").maybeSingle();
        if (insertError) break;
        if (!created) {
          const { data: same } = await db.from("led_wall_scenes").select("id, enabled")
            .eq("id", slide.id).eq("venue_id", venueId).eq("storage_path", slide.storagePath)
            .eq("kind", "media").eq("media_kind", "image").maybeSingle();
          if (!same) break;
          if (!same.enabled) disabled++;
        } else {
          await upsertMediaContentHash(db, {
            venueId,
            assetKind: "led_scene",
            assetId: slide.id,
            storagePath: slide.storagePath,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            sizeBytes: bytes.length,
            mediaType: "image/png",
          });
        }
        added++;
      } catch {
        break;
      }
    }
  }
  revalidatePath("/screens");
  revalidatePath("/dashboard");

  if (added < pending.length) {
    const saved = slides.length - pending.length + added;
    return { ok: false, message: `${saved} of ${slides.length} slides saved. Try again to finish without making duplicates.` } as const;
  }
  const noun = slides.length === 1 ? "slide" : "slides";
  const savedMessage = pending.length ? `Saved ${slides.length} Event Schedule ${noun}.` :
    `Already saved: ${slides.length} Event Schedule ${noun}.`;
  return { ok: true, message: `${savedMessage} ${disabled
    ? "Enable disabled slides in Manage scenes before using them." : "Find them in Uploads or the LED playlist picker."} Nothing went live.` } as const;
}
