"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { liveTvFlixMigrationMessage, loadLiveTvAdmin } from "@/lib/live-tv/admin-data";
import { channelNameKey } from "@/lib/live-tv/lineup";
import { sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import { advanceFlixSync } from "@/lib/live-tv/sync";
import { getServerStationGate } from "@/lib/server-station/context";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export type StationLiveChannel = {
  id: string;
  name: string;
  groupTitle: string | null;
  favorite: boolean;
  nowTitle: string | null;
  nextTitle: string | null;
  nowStop: string | null;
  nextStart: string | null;
  playbackCode: string | null;
};

async function gate() {
  const result = await getServerStationGate("access");
  if (!result.ok) return result;
  return { ok: true as const, client: createServiceRoleClient() ?? result.writeClient, venueId: result.venueId };
}

function revalidateWall() {
  revalidatePath("/server/tv");
  revalidatePath("/audience/tv");
  revalidatePath("/display/tv", "layout");
}

export async function loadServerStationLiveTvAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z
    .object({
      search: z.string().max(80).optional(),
      group: z.string().max(120).nullable().optional(),
      favorites: z.boolean().optional(),
      page: z.number().int().min(0).max(5000).optional(),
      prepare: z.boolean().optional(),
    })
    .safeParse(input ?? {});
  if (!parsed.success) return { ok: false as const, message: "Check the channel search." };
  let syncing = false;
  if (parsed.data.prepare) {
    const sync = await advanceFlixSync(gateResult.client, gateResult.venueId, { budgetMs: 8000 });
    syncing = sync.syncing;
  }
  const loaded = await loadLiveTvAdmin(gateResult.client, gateResult.venueId, {
    search: parsed.data.search,
    group: parsed.data.group,
    favorites: parsed.data.favorites,
    page: parsed.data.page,
  });
  if (!loaded.ok) {
    return {
      ok: false as const,
      message: /source_kind|name_key|playback_code/i.test(loaded.message) ? liveTvFlixMigrationMessage() : loaded.message,
    };
  }
  const { snapshot } = loaded;
  return {
    ok: true as const,
    channels: snapshot.channels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      groupTitle: channel.groupTitle,
      favorite: channel.favorite,
      nowTitle: channel.nowTitle,
      nextTitle: channel.nextTitle,
      nowStop: channel.nowStop,
      nextStart: channel.nextStart,
      playbackCode: channel.playbackCode,
    })),
    groups: snapshot.groups,
    totalChannels: snapshot.totalChannels,
    page: snapshot.page,
    pageSize: snapshot.pageSize,
    playing: snapshot.settings.playing,
    selectedChannelId: snapshot.settings.selectedChannelId,
    selectedName: snapshot.settings.selectedName,
    nowTitle: snapshot.settings.nowTitle,
    nextTitle: snapshot.settings.nextTitle,
    syncing,
  };
}

export async function continueServerStationLiveTvSyncAction() {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message, syncing: false };
  const sync = await advanceFlixSync(gateResult.client, gateResult.venueId, { budgetMs: 8000 });
  return { ok: true as const, syncing: sync.syncing };
}

export async function playServerStationChannelAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({ channelId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Pick a channel first." };
  const channel = await gateResult.client
    .from("live_tv_channels" as never)
    .select("id")
    .eq("id", parsed.data.channelId)
    .eq("venue_id", gateResult.venueId)
    .maybeSingle();
  if (channel.error || !channel.data) return { ok: false as const, message: "That channel is not on this venue." };
  const payload: Record<string, unknown> = {
    venue_id: gateResult.venueId,
    playing: true,
    selected_channel_id: parsed.data.channelId,
    external_title: null,
    external_stream_url: null,
  };
  let { error } = await gateResult.client.from("live_tv_settings" as never).upsert(payload as never, { onConflict: "venue_id" });
  if (error && /external_/i.test(error.message)) {
    delete payload.external_title;
    delete payload.external_stream_url;
    const retry = await gateResult.client.from("live_tv_settings" as never).upsert(payload as never, { onConflict: "venue_id" });
    error = retry.error;
  }
  if (error) return { ok: false as const, message: sanitizeErrorMessage(error.message) };
  revalidateWall();
  return { ok: true as const, message: "Playing on the wall." };
}

export async function stopServerStationLiveTvAction() {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const { error } = await gateResult.client
    .from("live_tv_settings" as never)
    .upsert({ venue_id: gateResult.venueId, playing: false } as never, { onConflict: "venue_id" });
  if (error) return { ok: false as const, message: sanitizeErrorMessage(error.message) };
  revalidateWall();
  return { ok: true as const, message: "The wall is back on standby." };
}

export async function favoriteServerStationChannelAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z.object({ channelId: z.string().uuid(), favorite: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "That channel could not be updated." };
  const current = await gateResult.client
    .from("live_tv_channels" as never)
    .select("name, name_key")
    .eq("id", parsed.data.channelId)
    .eq("venue_id", gateResult.venueId)
    .maybeSingle();
  const named = current.data as { name?: string; name_key?: string | null } | null;
  if (current.error || !named) return { ok: false as const, message: "That channel could not be updated." };
  const nameKey = named.name_key || (named.name ? channelNameKey(named.name) : null);
  if (nameKey && nameKey.length >= 3) {
    await gateResult.client
      .from("live_tv_channels" as never)
      .update({ favorite: parsed.data.favorite } as never)
      .eq("venue_id", gateResult.venueId)
      .eq("name_key", nameKey);
  }
  const { error } = await gateResult.client
    .from("live_tv_channels" as never)
    .update({ favorite: parsed.data.favorite } as never)
    .eq("id", parsed.data.channelId)
    .eq("venue_id", gateResult.venueId);
  if (error) return { ok: false as const, message: sanitizeErrorMessage(error.message) };
  revalidateWall();
  return { ok: true as const, message: parsed.data.favorite ? "Saved as a favorite." : "Favorite removed." };
}
