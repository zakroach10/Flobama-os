"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeLiveTv } from "@/lib/auth/permissions";
import { getStaffContext } from "@/lib/auth/staff";
import { isMissingLiveTvRelation, liveTvMigrationMessage } from "@/lib/live-tv/admin-data";
import { hostnameLabel, sanitizeErrorMessage } from "@/lib/live-tv/secrets";
import {
  emptySelection,
  selectChannel,
  setMuted,
  setVolume,
  startPlayback,
  stopPlayback,
  type LiveTvSelection,
} from "@/lib/live-tv/selection";
import { assessUrl } from "@/lib/live-tv/ssrf";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type LiveTvActionResult = { ok: true; message: string } | { ok: false; message: string };

function sqlHint(message: string) {
  if (isMissingLiveTvRelation(message)) return liveTvMigrationMessage();
  return sanitizeErrorMessage(message);
}

async function gate() {
  const context = await getStaffContext();
  if (context.status === "unconfigured") return { ok: false as const, message: "Supabase is not configured." };
  if (context.status === "unauthenticated") return { ok: false as const, message: "Sign in required." };
  if (context.status === "denied") return { ok: false as const, message: "You do not have staff access." };
  if (context.status === "error") return { ok: false as const, message: context.message };
  const allowed = authorizeLiveTv(context.role);
  if (!allowed.allowed) return { ok: false as const, message: allowed.reason };
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { ok: false as const, message: "Supabase is not configured." };
  return { ok: true as const, context, supabase };
}

function revalidateLiveTv() {
  revalidatePath("/audience");
  revalidatePath("/audience/tv");
  revalidatePath("/display/tv", "layout");
}

function optionalUrl(value: string | undefined, label: string) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return { ok: true as const, url: null };
  if (trimmed.length > 2000) return { ok: false as const, message: `${label} is too long.` };
  const assessed = assessUrl(trimmed);
  if (!assessed.ok) return { ok: false as const, message: assessed.reason };
  return { ok: true as const, url: trimmed };
}

async function ensureSettings(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
) {
  const { data, error } = await supabase
    .from("live_tv_settings" as never)
    .select("playing, selected_channel_id, volume, muted, show_channel_bug")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) return { ok: false as const, message: sqlHint(error.message) };
  const row = data as {
    playing?: boolean;
    selected_channel_id?: string | null;
    volume?: number | string;
    muted?: boolean;
    show_channel_bug?: boolean;
  } | null;
  if (!row) {
    const created = emptySelection();
    const { error: insertError } = await supabase.from("live_tv_settings" as never).insert({
      venue_id: venueId,
      playing: created.playing,
      selected_channel_id: created.selectedChannelId,
      volume: created.volume,
      muted: created.muted,
      show_channel_bug: created.showChannelBug,
    } as never);
    if (insertError) return { ok: false as const, message: sqlHint(insertError.message) };
    return { ok: true as const, selection: created };
  }
  const volume = Number(row.volume ?? 1);
  const selection: LiveTvSelection = {
    playing: row.playing === true,
    selectedChannelId: row.selected_channel_id ?? null,
    muted: row.muted === true,
    volume: Number.isFinite(volume) ? volume : 1,
    showChannelBug: row.show_channel_bug !== false,
  };
  return { ok: true as const, selection };
}

async function writeSelection(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  selection: LiveTvSelection,
  options: { clearExternal?: boolean } = {},
) {
  const payload: Record<string, unknown> = {
    venue_id: venueId,
    playing: selection.playing,
    selected_channel_id: selection.selectedChannelId,
    volume: selection.volume,
    muted: selection.muted,
    show_channel_bug: selection.showChannelBug,
  };
  if (options.clearExternal) {
    payload.external_title = null;
    payload.external_stream_url = null;
  }
  const { error } = await supabase.from("live_tv_settings" as never).upsert(payload as never, { onConflict: "venue_id" });
  if (error && options.clearExternal && /external_stream|external_title/i.test(error.message)) {
    delete payload.external_title;
    delete payload.external_stream_url;
    const retry = await supabase.from("live_tv_settings" as never).upsert(payload as never, { onConflict: "venue_id" });
    if (retry.error) return { ok: false as const, message: sqlHint(retry.error.message) };
    return { ok: true as const };
  }
  if (error) return { ok: false as const, message: sqlHint(error.message) };
  return { ok: true as const };
}

export async function saveLiveTvPlaylistAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      label: z.string().trim().max(120).optional(),
      sourceUrl: z.string().max(2000).optional(),
      sourceText: z.string().max(2_000_000).optional(),
      epgUrl: z.string().max(2000).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the playlist fields." };
  const sourceUrl = optionalUrl(parsed.data.sourceUrl, "Playlist link");
  if (!sourceUrl.ok) return sourceUrl;
  const epgUrl = optionalUrl(parsed.data.epgUrl, "Guide link");
  if (!epgUrl.ok) return epgUrl;
  const sourceText = parsed.data.sourceText?.trim() ?? "";
  if (!sourceUrl.url && sourceText.length < 8) {
    return { ok: false, message: "Add a playlist link or paste M3U text." };
  }
  if (sourceUrl.url && sourceText) return { ok: false, message: "Use a playlist link or pasted text, not both." };
  const label = parsed.data.label?.trim() || (sourceUrl.url ? hostnameLabel(sourceUrl.url) : "Pasted playlist");
  const { error } = await gateResult.supabase.from("live_tv_playlists" as never).insert({
    venue_id: gateResult.context.venue.id,
    label: label.slice(0, 120),
    source_url: sourceUrl.url,
    source_text: sourceText || null,
    epg_url: epgUrl.url,
  } as never);
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: "Playlist saved. Refresh it to load channels." };
}

export async function updateLiveTvPlaylistAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      playlistId: z.string().uuid(),
      label: z.string().trim().max(120).optional(),
      sourceUrl: z.string().max(2000).optional(),
      sourceText: z.string().max(2_000_000).optional(),
      epgUrl: z.string().max(2000).optional(),
      clearEpg: z.boolean().optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the playlist fields." };
  const sourceUrl = optionalUrl(parsed.data.sourceUrl, "Playlist link");
  if (!sourceUrl.ok) return sourceUrl;
  const epgUrl = optionalUrl(parsed.data.epgUrl, "Guide link");
  if (!epgUrl.ok) return epgUrl;
  const sourceText = parsed.data.sourceText?.trim() ?? "";
  const patch: Record<string, unknown> = {};
  if (parsed.data.label?.trim()) patch.label = parsed.data.label.trim().slice(0, 120);
  if (sourceUrl.url) {
    patch.source_url = sourceUrl.url;
    patch.source_text = null;
    patch.label = patch.label ?? hostnameLabel(sourceUrl.url);
  } else if (sourceText) {
    patch.source_text = sourceText;
    patch.source_url = null;
  }
  if (parsed.data.clearEpg) patch.epg_url = null;
  else if (epgUrl.url) patch.epg_url = epgUrl.url;
  if (Object.keys(patch).length === 0) return { ok: true, message: "No changes." };
  const { error } = await gateResult.supabase
    .from("live_tv_playlists" as never)
    .update(patch as never)
    .eq("id", parsed.data.playlistId)
    .eq("venue_id", gateResult.context.venue.id);
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: "Playlist updated. Refresh it to reload channels." };
}

export async function deleteLiveTvPlaylistAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z.object({ playlistId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Playlist not found." };
  const { error } = await gateResult.supabase
    .from("live_tv_playlists" as never)
    .delete()
    .eq("id", parsed.data.playlistId)
    .eq("venue_id", gateResult.context.venue.id);
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: "Playlist removed." };
}

export async function setLiveTvPlaybackAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      playing: z.boolean().optional(),
      channelId: z.string().uuid().nullable().optional(),
      volume: z.number().min(0).max(1).optional(),
      muted: z.boolean().optional(),
      showChannelBug: z.boolean().optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the playback controls." };
  const current = await ensureSettings(gateResult.supabase, gateResult.context.venue.id);
  if (!current.ok) return current;
  let selection = current.selection;
  if (parsed.data.channelId) selection = selectChannel(selection, parsed.data.channelId);
  if (typeof parsed.data.volume === "number") selection = setVolume(selection, parsed.data.volume);
  if (typeof parsed.data.muted === "boolean") selection = setMuted(selection, parsed.data.muted);
  if (typeof parsed.data.showChannelBug === "boolean") {
    selection = { ...selection, showChannelBug: parsed.data.showChannelBug };
  }
  if (parsed.data.playing === true) {
    if (!selection.selectedChannelId) {
      const external = await gateResult.supabase
        .from("live_tv_settings" as never)
        .select("external_stream_url")
        .eq("venue_id", gateResult.context.venue.id)
        .maybeSingle();
      const row = external.data as { external_stream_url?: string | null } | null;
      if (external.error && /external_stream_url/i.test(external.error.message)) {
        return { ok: false, message: "Pick a channel first." };
      }
      if (!row?.external_stream_url) return { ok: false, message: "Pick a channel first." };
      selection = { ...selection, playing: true };
    } else {
      const started = startPlayback(selection);
      if (!started.ok) return started;
      selection = started.state;
    }
  } else if (parsed.data.playing === false) {
    selection = stopPlayback(selection);
  }
  const wrote = await writeSelection(gateResult.supabase, gateResult.context.venue.id, selection, {
    clearExternal: Boolean(parsed.data.channelId),
  });
  if (!wrote.ok) return wrote;
  revalidateLiveTv();
  return { ok: true, message: selection.playing ? "Live TV is playing." : "Live TV is stopped." };
}

export async function moveLiveTvChannelAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z
    .object({
      channelId: z.string().uuid(),
      direction: z.union([z.literal(-1), z.literal(1)]),
      search: z.string().max(80).optional(),
      group: z.string().max(120).nullable().optional(),
      favorites: z.boolean().optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "That channel could not be moved." };
  const { error } = await gateResult.supabase.rpc(
    "live_tv_move_channel" as never,
    {
      p_channel_id: parsed.data.channelId,
      p_direction: parsed.data.direction,
      p_search: parsed.data.search?.trim() || null,
      p_group: parsed.data.group ?? null,
      p_favorites: Boolean(parsed.data.favorites),
    } as never,
  );
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: "Channel order updated." };
}

export async function reorderLiveTvChannelsAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z.object({ channelIds: z.array(z.string().uuid()).min(2).max(80) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "That order could not be saved." };
  const { error } = await gateResult.supabase.rpc(
    "live_tv_apply_order" as never,
    { p_ids: parsed.data.channelIds } as never,
  );
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: "Channel order updated." };
}

export async function setLiveTvFavoriteAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z.object({ channelId: z.string().uuid(), favorite: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "That channel could not be updated." };
  const { error } = await gateResult.supabase
    .from("live_tv_channels" as never)
    .update({ favorite: parsed.data.favorite } as never)
    .eq("id", parsed.data.channelId)
    .eq("venue_id", gateResult.context.venue.id);
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: parsed.data.favorite ? "Channel saved as a favorite." : "Favorite removed." };
}

export async function setLiveTvProxyAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z.object({ enabled: z.boolean(), hosts: z.string().max(4000) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the proxy settings." };
  const hosts: string[] = [];
  for (const line of parsed.data.hosts.split(/\n|,/)) {
    const host = line.trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
    if (!host) continue;
    if (host.includes("://") || host.includes("/") || !/^[a-z0-9.-]+$/.test(host)) {
      return { ok: false, message: "Enter extra host names only, one per line." };
    }
    const assessed = assessUrl(`https://${host}/`);
    if (!assessed.ok) return { ok: false, message: assessed.reason };
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length > 40) return { ok: false, message: "List at most 40 extra hosts." };
  const current = await ensureSettings(gateResult.supabase, gateResult.context.venue.id);
  if (!current.ok) return current;
  const { error } = await gateResult.supabase
    .from("live_tv_settings" as never)
    .update({ proxy_enabled: parsed.data.enabled, proxy_hosts: hosts } as never)
    .eq("venue_id", gateResult.context.venue.id);
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return {
    ok: true,
    message: parsed.data.enabled ? "Proxy is on for channels that fail in the browser." : "Proxy is off.",
  };
}

export async function setLiveTvRefreshIntervalAction(input: unknown): Promise<LiveTvActionResult> {
  const gateResult = await gate();
  if (!gateResult.ok) return gateResult;
  const parsed = z.object({ minutes: z.number().int().min(15).max(1440) }).safeParse(input);
  if (!parsed.success) return { ok: false, message: "Use an interval from 15 to 1440 minutes." };
  const current = await ensureSettings(gateResult.supabase, gateResult.context.venue.id);
  if (!current.ok) return current;
  const { error } = await gateResult.supabase
    .from("live_tv_settings" as never)
    .update({ refresh_interval_minutes: parsed.data.minutes } as never)
    .eq("venue_id", gateResult.context.venue.id);
  if (error) return { ok: false, message: sqlHint(error.message) };
  revalidateLiveTv();
  return { ok: true, message: `Playlists refresh every ${parsed.data.minutes} minutes.` };
}

export async function searchLiveTvChannelsAction(input: unknown) {
  const gateResult = await gate();
  if (!gateResult.ok) return { ok: false as const, message: gateResult.message };
  const parsed = z
    .object({
      search: z.string().max(80).optional(),
      group: z.string().max(120).nullable().optional(),
      favorites: z.boolean().optional(),
      page: z.number().int().min(0).max(5000).optional(),
    })
    .safeParse(input ?? {});
  if (!parsed.success) return { ok: false as const, message: "Check the channel search." };
  const { loadLiveTvAdmin } = await import("@/lib/live-tv/admin-data");
  const loaded = await loadLiveTvAdmin(gateResult.supabase, gateResult.context.venue.id, {
    search: parsed.data.search,
    group: parsed.data.group,
    favorites: parsed.data.favorites,
    page: parsed.data.page,
  });
  if (!loaded.ok) return { ok: false as const, message: loaded.message };
  return {
    ok: true as const,
    channels: loaded.snapshot.channels,
    totalChannels: loaded.snapshot.totalChannels,
    groups: loaded.snapshot.groups,
    page: loaded.snapshot.page,
    pageSize: loaded.snapshot.pageSize,
  };
}
