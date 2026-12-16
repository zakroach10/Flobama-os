import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_CHALLENGE_SQL } from "@/lib/constants";
import type { Database } from "@/lib/database.types";
import type { FoodChallengeAttempt, FoodChallengeRepository, WaiverSignal } from "@/lib/food-challenge/service";

type AttemptDb = Database["public"]["Tables"]["food_challenge_attempts"]["Row"];
type SignalDb = Database["public"]["Tables"]["food_challenge_waiver_signals"]["Row"];

export function isMissingFoodChallengeRelation(message: string | null | undefined) {
  return /food_challenge_/i.test(message ?? "") && /does not exist|schema cache|could not find/i.test(message ?? "");
}

export function classifyFoodChallengeUniqueViolation(message: string, code?: string | null) {
  const duplicate = code === "23505" || /duplicate key|unique constraint/i.test(message);
  if (!duplicate) return null;
  if (/one_open/i.test(message)) return "venue_busy" as const;
  return "contact_taken" as const;
}

export class FoodChallengeStoreError extends Error {
  missingTable: boolean;

  constructor(message: string, missingTable = false) {
    super(message);
    this.name = "FoodChallengeStoreError";
    this.missingTable = missingTable;
  }
}

function storeError(error: { message: string }) {
  if (isMissingFoodChallengeRelation(error.message)) {
    throw new FoodChallengeStoreError(
      `Apply ${FOOD_CHALLENGE_SQL} in the Supabase SQL editor, then try again.`,
      true,
    );
  }
  throw new FoodChallengeStoreError(error.message);
}

function clip(value: string | null, max: number) {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

export function attemptFromRow(row: AttemptDb): FoodChallengeAttempt {
  const status = row.status === "won" || row.status === "lost" ? row.status : "in_progress";
  const tagSyncStatus = row.tag_sync_status === "synced" || row.tag_sync_status === "failed" ? row.tag_sync_status : "pending";
  return {
    id: row.id,
    venueId: row.venue_id,
    ghlContactId: row.ghl_contact_id,
    participantName: row.participant_name,
    email: row.email,
    phone: row.phone,
    status,
    countdownMs: row.countdown_ms,
    wallLabel: row.wall_label,
    timerStartedAt: row.timer_started_at,
    resultTag: row.result_tag,
    tagSyncStatus,
    tagSyncError: row.tag_sync_error,
    tagSyncedAt: row.tag_synced_at,
    ghlOpportunityId: row.ghl_opportunity_id,
    ghlOpportunityCount: row.ghl_opportunity_count,
    startedBy: row.started_by,
    resultBy: row.result_by,
    finishedAt: row.finished_at,
  };
}

function attemptToRow(attempt: FoodChallengeAttempt): Database["public"]["Tables"]["food_challenge_attempts"]["Insert"] {
  return {
    id: attempt.id,
    venue_id: attempt.venueId,
    ghl_contact_id: attempt.ghlContactId,
    participant_name: attempt.participantName,
    email: clip(attempt.email, 320),
    phone: clip(attempt.phone, 40),
    status: attempt.status,
    countdown_ms: attempt.countdownMs,
    wall_label: attempt.wallLabel,
    timer_started_at: attempt.timerStartedAt,
    result_tag: attempt.resultTag,
    tag_sync_status: attempt.tagSyncStatus,
    tag_sync_error: clip(attempt.tagSyncError, 500),
    tag_synced_at: attempt.tagSyncedAt,
    ghl_opportunity_id: attempt.ghlOpportunityId,
    ghl_opportunity_count: attempt.ghlOpportunityCount,
    started_by: clip(attempt.startedBy, 120),
    result_by: clip(attempt.resultBy, 120),
    finished_at: attempt.finishedAt,
  };
}

function attemptToUpdate(attempt: FoodChallengeAttempt): Database["public"]["Tables"]["food_challenge_attempts"]["Update"] {
  const row = attemptToRow(attempt);
  return {
    participant_name: row.participant_name,
    email: row.email,
    phone: row.phone,
    status: row.status,
    countdown_ms: row.countdown_ms,
    wall_label: row.wall_label,
    timer_started_at: row.timer_started_at,
    result_tag: row.result_tag,
    tag_sync_status: row.tag_sync_status,
    tag_sync_error: row.tag_sync_error,
    tag_synced_at: row.tag_synced_at,
    ghl_opportunity_id: row.ghl_opportunity_id,
    ghl_opportunity_count: row.ghl_opportunity_count,
    started_by: row.started_by,
    result_by: row.result_by,
    finished_at: row.finished_at,
  };
}

function signalFromRow(row: SignalDb): WaiverSignal {
  return {
    ghlContactId: row.ghl_contact_id,
    participantName: row.participant_name,
    email: row.email,
    phone: row.phone,
    receivedAt: row.received_at,
  };
}

export function createFoodChallengeRepository(db: SupabaseClient<Database>): FoodChallengeRepository {
  return {
    async listAttempts(venueId, contactIds) {
      const open = await db
        .from("food_challenge_attempts")
        .select("*")
        .eq("venue_id", venueId)
        .eq("status", "in_progress");
      if (open.error) storeError(open.error);
      const ids = [...new Set(contactIds.filter(Boolean))];
      let extra: AttemptDb[] = [];
      if (ids.length > 0) {
        const matched = await db
          .from("food_challenge_attempts")
          .select("*")
          .eq("venue_id", venueId)
          .in("ghl_contact_id", ids);
        if (matched.error) storeError(matched.error);
        extra = (matched.data ?? []) as AttemptDb[];
      }
      const byId = new Map<string, FoodChallengeAttempt>();
      for (const row of [...((open.data ?? []) as AttemptDb[]), ...extra]) {
        const attempt = attemptFromRow(row);
        byId.set(attempt.id, attempt);
      }
      return [...byId.values()];
    },

    async getAttempt(venueId, id) {
      const { data, error } = await db
        .from("food_challenge_attempts")
        .select("*")
        .eq("venue_id", venueId)
        .eq("id", id)
        .maybeSingle();
      if (error) storeError(error);
      return data ? attemptFromRow(data as AttemptDb) : null;
    },

    async insertAttempt(attempt) {
      const { error } = await db.from("food_challenge_attempts").insert(attemptToRow(attempt));
      if (!error) return { ok: true };
      const code = classifyFoodChallengeUniqueViolation(error.message, error.code);
      if (code) return { ok: false, code, message: error.message };
      if (isMissingFoodChallengeRelation(error.message)) storeError(error);
      return { ok: false, code: "error", message: error.message };
    },

    async updateAttempt(attempt) {
      const { error } = await db
        .from("food_challenge_attempts")
        .update(attemptToUpdate(attempt))
        .eq("venue_id", attempt.venueId)
        .eq("id", attempt.id);
      if (error) storeError(error);
    },

    async claimResult(attempt) {
      const { data, error } = await db
        .from("food_challenge_attempts")
        .update(attemptToUpdate(attempt))
        .eq("venue_id", attempt.venueId)
        .eq("id", attempt.id)
        .eq("status", "in_progress")
        .select("id");
      if (error) {
        if (isMissingFoodChallengeRelation(error.message)) storeError(error);
        return { ok: false as const, code: "error" as const, message: error.message };
      }
      if (!data || data.length === 0) return { ok: false as const, code: "not_in_progress" as const, message: "Already recorded." };
      return { ok: true as const };
    },

    async deleteAttempt(venueId, id) {
      const { error } = await db.from("food_challenge_attempts").delete().eq("venue_id", venueId).eq("id", id);
      if (error) storeError(error);
    },

    async listRecentSignals(venueId, sinceIso) {
      const { data, error } = await db
        .from("food_challenge_waiver_signals")
        .select("*")
        .eq("venue_id", venueId)
        .gte("received_at", sinceIso)
        .order("received_at", { ascending: false })
        .limit(50);
      if (error) storeError(error);
      return ((data ?? []) as SignalDb[]).map(signalFromRow);
    },

    async upsertSignal(venueId, signal) {
      const { error } = await db.from("food_challenge_waiver_signals").upsert(
        {
          venue_id: venueId,
          ghl_contact_id: signal.ghlContactId,
          participant_name: signal.participantName.slice(0, 120),
          email: clip(signal.email, 320),
          phone: clip(signal.phone, 40),
          received_at: signal.receivedAt,
        },
        { onConflict: "venue_id,ghl_contact_id" },
      );
      if (error) storeError(error);
    },
  };
}
