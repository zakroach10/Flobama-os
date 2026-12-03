import type { SupabaseClient } from "@supabase/supabase-js";
import { decideFlixLockout, flixLockError, lockUntilFromError } from "@/lib/live-tv/lockout";

type Client = SupabaseClient;
type Lock = { untilMs: number; strikes: number };

const memory = new Map<string, Lock>();
let processUntil = 0;

export function resetFlixGuard() {
  memory.clear();
  processUntil = 0;
}

export function pauseFlixProcess(untilMs: number) {
  if (untilMs > processUntil) processUntil = untilMs;
}

export function flixProcessPaused(now = Date.now()): boolean {
  return processUntil > now;
}

export async function readFlixLock(client: Client, venueId: string, now = Date.now()): Promise<Lock | null> {
  const cached = memory.get(venueId);
  const remembered = cached && cached.untilMs > now ? cached : null;
  const settings = await client
    .from("live_tv_settings" as never)
    .select("flix_locked_until, flix_lock_strikes")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (!settings.error) {
    const row = settings.data as { flix_locked_until?: string | null; flix_lock_strikes?: number } | null;
    const until = Date.parse(row?.flix_locked_until ?? "");
    const strikes = Number(row?.flix_lock_strikes ?? 0);
    if (Number.isFinite(until) && until > now) {
      const lock = { untilMs: until, strikes: Number.isFinite(strikes) ? strikes : 1 };
      memory.set(venueId, lock);
      pauseFlixProcess(until);
      return lock;
    }
  }
  const lists = await client.from("live_tv_playlists" as never).select("last_error").eq("venue_id", venueId).limit(20);
  let best = remembered;
  if (!lists.error) {
    for (const row of (lists.data ?? []) as Array<{ last_error?: string | null }>) {
      const until = lockUntilFromError(row.last_error);
      if (until && until > now && (!best || until > best.untilMs)) {
        best = { untilMs: until, strikes: best?.strikes ?? 1 };
      }
    }
  }
  if (best) {
    memory.set(venueId, best);
    pauseFlixProcess(best.untilMs);
  }
  return best;
}

export async function recordFlixLock(
  client: Client,
  venueId: string,
  input: {
    now: number;
    bodyText: string | null;
    retryAfterHeader: string | null;
    headerReadable: boolean;
  },
): Promise<Lock> {
  const existing = await readFlixLock(client, venueId, input.now);
  const decision = decideFlixLockout({
    now: input.now,
    bodyText: input.bodyText,
    retryAfterHeader: input.retryAfterHeader,
    previousStrikes: existing?.strikes ?? 0,
    headerReadable: input.headerReadable,
  });
  memory.set(venueId, decision);
  pauseFlixProcess(decision.untilMs);
  await client
    .from("live_tv_settings" as never)
    .update({
      flix_locked_until: new Date(decision.untilMs).toISOString(),
      flix_lock_strikes: decision.strikes,
    } as never)
    .eq("venue_id", venueId);
  await client
    .from("live_tv_playlists" as never)
    .update({ last_error: flixLockError(decision.untilMs) } as never)
    .eq("venue_id", venueId);
  return decision;
}
