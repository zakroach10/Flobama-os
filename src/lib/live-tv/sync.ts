import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureFlixPlaylists } from "@/lib/live-tv/flix";
import { refreshLiveTvPlaylist } from "@/lib/live-tv/refresh";

type Client = SupabaseClient;

type PlaylistDue = {
  id: string;
  last_refreshed_at: string | null;
  epg_pending: boolean;
  pending_generation: number | null;
  pending_token: string | null;
  last_error: string | null;
};

/**
 * Make sure FloBama's five provider rows exist when the account env is set,
 * then import one due playlist for a short budget. The caller repeats this until syncing is false.
 */
export async function markFlixRefreshDue(client: Client, venueId: string) {
  await client
    .from("live_tv_playlists" as never)
    .update({ last_refreshed_at: null } as never)
    .eq("venue_id", venueId);
}

export async function advanceFlixSync(
  client: Client,
  venueId: string,
  options: { budgetMs: number } = { budgetMs: 8000 },
): Promise<{ syncing: boolean }> {
  await ensureFlixPlaylists(client, venueId);
  const { data, error } = await client
    .from("live_tv_playlists" as never)
    .select("id, last_refreshed_at, epg_pending, pending_generation, pending_token, last_error")
    .eq("venue_id", venueId)
    .order("last_refreshed_at", { ascending: true, nullsFirst: true });
  if (error) return { syncing: false };
  const playlists = (data ?? []) as PlaylistDue[];
  if (playlists.length === 0) return { syncing: false };

  const settings = await client
    .from("live_tv_settings" as never)
    .select("refresh_interval_minutes")
    .eq("venue_id", venueId)
    .maybeSingle();
  const minutes = Number((settings.data as { refresh_interval_minutes?: number } | null)?.refresh_interval_minutes ?? 360);
  const intervalMs = (Number.isFinite(minutes) ? minutes : 360) * 60_000;
  const now = Date.now();
  const due = playlists
    .filter((playlist) => {
      if (playlist.epg_pending || playlist.pending_generation != null) return true;
      if (!playlist.last_refreshed_at) return true;
      return now - Date.parse(playlist.last_refreshed_at) >= intervalMs;
    })
    .sort((left, right) => {
      const pending = Number(right.pending_generation != null) - Number(left.pending_generation != null);
      if (pending !== 0) return pending;
      return Number(Boolean(left.last_error)) - Number(Boolean(right.last_error));
    });
  if (due.length === 0) return { syncing: false };

  const next = due[0];
  if (!next) return { syncing: false };
  const result = await refreshLiveTvPlaylist(client, next.id, {
    budgetMs: options.budgetMs,
    resumeToken: next.pending_generation != null ? next.pending_token : null,
  });
  if (!result.ok) {
    return { syncing: due.some((playlist) => playlist.id !== next.id && !playlist.last_error) };
  }
  return { syncing: !result.done || due.length > 1 };
}
