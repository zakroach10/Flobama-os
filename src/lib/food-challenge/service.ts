import { randomUUID } from "node:crypto";
import { LED_TIMER_MAX_MS, LED_TIMER_WON_HOLD_MS, type LedTimerSnapshot } from "@/lib/screens/led-timer";
import { foodChallengeStartEligibility, type FoodChallengeBlockReason } from "@/lib/food-challenge/eligibility";
import {
  contactShowsWaiverTag,
  type FoodChallengeContact,
} from "@/lib/food-challenge/ghl";
import { foodChallengeParticipantName, foodChallengeWallLabel, foodChallengeWonLabel } from "@/lib/food-challenge/label";
import { foodChallengePipelineHandoff, snapshotOpportunity } from "@/lib/food-challenge/pipeline";
import { foodChallengeResultFromClock, type FoodChallengeResult } from "@/lib/food-challenge/tags";
import { FoodChallengeStoreError } from "@/lib/food-challenge/store";

export const FOOD_CHALLENGE_SIGNAL_FRESH_MS = 48 * 60 * 60 * 1000;
export const FOOD_CHALLENGE_WEBHOOK_CONFIRM_LIMIT = 10;
export const FOOD_CHALLENGE_LIST_POLL_MS = 15_000;

export type FoodChallengeAttempt = {
  id: string;
  venueId: string;
  ghlContactId: string;
  participantName: string;
  email: string | null;
  phone: string | null;
  status: "in_progress" | "won" | "lost";
  countdownMs: number;
  wallLabel: string;
  timerStartedAt: string | null;
  resultTag: "Challenge Won" | "Challenge Lost" | null;
  tagSyncStatus: "pending" | "synced" | "failed";
  tagSyncError: string | null;
  tagSyncedAt: string | null;
  ghlOpportunityId: string | null;
  ghlOpportunityCount: number;
  startedBy: string | null;
  resultBy: string | null;
  finishedAt: string | null;
};

export type WaiverSignal = {
  ghlContactId: string;
  participantName: string;
  email: string | null;
  phone: string | null;
  receivedAt: string;
};

export type FoodChallengeRepository = {
  listAttempts(venueId: string, contactIds: string[]): Promise<FoodChallengeAttempt[]>;
  getAttempt(venueId: string, id: string): Promise<FoodChallengeAttempt | null>;
  insertAttempt(
    attempt: FoodChallengeAttempt,
  ): Promise<{ ok: true } | { ok: false; code: "contact_taken" | "venue_busy" | "error"; message: string }>;
  updateAttempt(attempt: FoodChallengeAttempt): Promise<void>;
  claimResult(
    attempt: FoodChallengeAttempt,
  ): Promise<{ ok: true } | { ok: false; code: "not_in_progress" | "error"; message: string }>;
  deleteAttempt(venueId: string, id: string): Promise<void>;
  listRecentSignals(venueId: string, sinceIso: string): Promise<WaiverSignal[]>;
  upsertSignal(venueId: string, signal: WaiverSignal): Promise<void>;
};

export type FoodChallengeGhlPort = {
  configured: boolean;
  searchWaiverSigned(
    query: string,
  ): Promise<{ ok: true; contacts: FoodChallengeContact[]; total: number | null } | { ok: false; message: string }>;
  getContact(contactId: string): Promise<{ ok: true; contact: FoodChallengeContact } | { ok: false; message: string }>;
  addResultTag(contactId: string, tag: string): Promise<{ ok: true } | { ok: false; message: string }>;
};

export type FoodChallengeTimerResult = {
  ok: boolean;
  message: string;
  timer?: LedTimerSnapshot;
  serverNow?: string;
};

export type FoodChallengeTimerPort = {
  start(input: { label: string; durationMs: number }): Promise<FoodChallengeTimerResult>;
  control(action: "pause" | "resume" | "stop"): Promise<FoodChallengeTimerResult>;
};

export type FoodChallengeCode =
  | "unconfigured"
  | "stale_tag"
  | "unconfirmed"
  | "in_progress"
  | "completed"
  | "venue_busy"
  | "tag_failed"
  | "duplicate"
  | "not_found"
  | "timer"
  | "missing_table"
  | "invalid"
  | "error";

export type FoodChallengeContactRow = {
  contactId: string;
  name: string;
  email: string | null;
  phone: string | null;
  source: "search" | "webhook" | "attempt";
  hasWaiverTag: boolean;
  startEnabled: boolean;
  blockedReason: FoodChallengeBlockReason | null;
  statusLabel: string;
  confirmError: string | null;
  attempt: FoodChallengeAttempt | null;
};

export type FoodChallengeBoard = {
  configured: boolean;
  searchError: string | null;
  syncNote: string | null;
  contacts: FoodChallengeContactRow[];
  activeAttempt: FoodChallengeAttempt | null;
};

export type FoodChallengeCommandResult = {
  ok: boolean;
  message: string;
  code?: FoodChallengeCode;
  attempt?: FoodChallengeAttempt | null;
  timer?: LedTimerSnapshot;
  serverNow?: string;
};

function failure(code: FoodChallengeCode, message: string, extra?: Partial<FoodChallengeCommandResult>): FoodChallengeCommandResult {
  return { ok: false, code, message, ...extra };
}

function storeFailure(error: unknown): FoodChallengeCommandResult | null {
  if (error instanceof FoodChallengeStoreError) {
    return failure(error.missingTable ? "missing_table" : "error", error.message);
  }
  return null;
}

function clipError(message: string) {
  return message.replace(/\s+/g, " ").trim().slice(0, 500);
}

export function validateChallengeCountdown(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 1000 || durationMs > LED_TIMER_MAX_MS) {
    return "Set a countdown between 1 second and 12 hours.";
  }
  return null;
}

function statusLabel(input: {
  blocked: FoodChallengeBlockReason | null;
  attempt: FoodChallengeAttempt | null;
  confirmError: string | null;
}) {
  if (input.confirmError && !input.attempt) return "Could not confirm the waiver tag";
  if (!input.attempt) {
    if (input.blocked === "venue_busy") return "Wait for the attempt already on the wall";
    if (input.blocked === "missing_tag") return "Waiver Signed tag is not on this contact";
    if (input.blocked === "unconfirmed") return "Waiting on a tag check";
    return "Ready to start";
  }
  if (input.attempt.status === "in_progress") return "Attempting now";
  const word = input.attempt.status === "won" ? "Won" : "Lost";
  if (input.attempt.tagSyncStatus === "synced") return `${word} — tag is on the contact`;
  if (input.attempt.tagSyncStatus === "failed") return `${word} — tag did not save in GoHighLevel`;
  return `${word} — tag sync has not finished`;
}

function rowFor(input: {
  contactId: string;
  name: string;
  email: string | null;
  phone: string | null;
  source: FoodChallengeContactRow["source"];
  hasWaiverTag: boolean;
  tagConfirmed: boolean;
  confirmError: string | null;
  attempt: FoodChallengeAttempt | null;
  openContactId: string | null;
}): FoodChallengeContactRow {
  const decision = foodChallengeStartEligibility({
    hasWaiverTag: input.hasWaiverTag,
    tagConfirmed: input.tagConfirmed,
    contactId: input.contactId,
    attemptStatus: input.attempt?.status ?? null,
    openContactId: input.openContactId,
  });
  const blocked = decision.start ? null : decision.reason;
  return {
    contactId: input.contactId,
    name: foodChallengeParticipantName(input.name),
    email: input.email,
    phone: input.phone,
    source: input.source,
    hasWaiverTag: input.hasWaiverTag,
    startEnabled: decision.start,
    blockedReason: blocked,
    statusLabel: statusLabel({ blocked, attempt: input.attempt, confirmError: input.confirmError }),
    confirmError: input.confirmError,
    attempt: input.attempt,
  };
}

export async function listFoodChallengeBoard(input: {
  venueId: string;
  query?: string;
  nowMs?: number;
  ghl: FoodChallengeGhlPort;
  repo: FoodChallengeRepository;
}): Promise<FoodChallengeBoard> {
  const nowMs = input.nowMs ?? Date.now();
  const query = (input.query ?? "").trim();
  if (!input.ghl.configured) {
    return {
      configured: false,
      searchError: null,
      syncNote: "GoHighLevel is not connected. Set GHL_PRIVATE_TOKEN and GHL_LOCATION_ID on the server.",
      contacts: [],
      activeAttempt: null,
    };
  }

  const search = await input.ghl.searchWaiverSigned(query);
  let signals: WaiverSignal[] = [];
  try {
    signals = await input.repo.listRecentSignals(input.venueId, new Date(nowMs - FOOD_CHALLENGE_SIGNAL_FRESH_MS).toISOString());
  } catch (error) {
    const stored = storeFailure(error);
    if (stored && !search.ok) {
      return {
        configured: true,
        searchError: search.message,
        syncNote: stored.message,
        contacts: [],
        activeAttempt: null,
      };
    }
    if (stored?.code === "missing_table") {
      return {
        configured: true,
        searchError: search.ok ? null : search.message,
        syncNote: stored.message,
        contacts: [],
        activeAttempt: null,
      };
    }
  }

  const searchContacts = search.ok ? search.contacts : [];
  const searchIds = new Set(searchContacts.map((contact) => contact.id));
  const pendingSignals = signals.filter((signal) => !searchIds.has(signal.ghlContactId)).slice(0, FOOD_CHALLENGE_WEBHOOK_CONFIRM_LIMIT);
  const confirmed = new Map<string, { contact: FoodChallengeContact | null; error: string | null }>();
  for (const signal of pendingSignals) {
    const loaded = await input.ghl.getContact(signal.ghlContactId);
    if (loaded.ok) confirmed.set(signal.ghlContactId, { contact: loaded.contact, error: null });
    else confirmed.set(signal.ghlContactId, { contact: null, error: loaded.message });
  }

  const contactIds = [
    ...searchContacts.map((contact) => contact.id),
    ...pendingSignals.map((signal) => signal.ghlContactId),
  ];
  let attempts: FoodChallengeAttempt[] = [];
  try {
    attempts = await input.repo.listAttempts(input.venueId, contactIds);
  } catch (error) {
    const stored = storeFailure(error);
    return {
      configured: true,
      searchError: search.ok ? stored?.message ?? "Could not load attempts." : search.message,
      syncNote: stored?.message ?? null,
      contacts: [],
      activeAttempt: null,
    };
  }

  const attemptByContact = new Map(attempts.map((attempt) => [attempt.ghlContactId, attempt]));
  const open = attempts.find((attempt) => attempt.status === "in_progress") ?? null;
  const rows: FoodChallengeContactRow[] = [];

  for (const contact of searchContacts) {
    const hasWaiverTag = contactShowsWaiverTag(contact, "search");
    rows.push(
      rowFor({
        contactId: contact.id,
        name: contact.name ?? "",
        email: contact.email,
        phone: contact.phone,
        source: "search",
        hasWaiverTag,
        tagConfirmed: true,
        confirmError: null,
        attempt: attemptByContact.get(contact.id) ?? null,
        openContactId: open?.ghlContactId ?? null,
      }),
    );
  }

  for (const signal of pendingSignals) {
    const check = confirmed.get(signal.ghlContactId);
    const contact = check?.contact ?? null;
    const hasWaiverTag = contact ? contactShowsWaiverTag(contact, "direct") : false;
    rows.push(
      rowFor({
        contactId: signal.ghlContactId,
        name: contact?.name || signal.participantName,
        email: contact?.email ?? signal.email,
        phone: contact?.phone ?? signal.phone,
        source: "webhook",
        hasWaiverTag,
        tagConfirmed: Boolean(contact?.tagsKnown) && !check?.error,
        confirmError: check?.error ?? null,
        attempt: attemptByContact.get(signal.ghlContactId) ?? null,
        openContactId: open?.ghlContactId ?? null,
      }),
    );
  }

  if (open && !rows.some((row) => row.contactId === open.ghlContactId)) {
    rows.unshift(
      rowFor({
        contactId: open.ghlContactId,
        name: open.participantName,
        email: open.email,
        phone: open.phone,
        source: "attempt",
        hasWaiverTag: true,
        tagConfirmed: true,
        confirmError: null,
        attempt: open,
        openContactId: open.ghlContactId,
      }),
    );
  }

  let syncNote: string | null = null;
  if (!search.ok) {
    syncNote =
      "Live contact search failed. Names from the waiver webhook can still show here. Start re-checks the Waiver Signed tag before the timer runs.";
  } else if (search.total != null && search.total > search.contacts.length) {
    syncNote = `Showing the ${search.contacts.length} most recently updated signed contacts of ${search.total}. Search by name to narrow the list. GoHighLevel search can lag a new tag by a few seconds.`;
  } else if (pendingSignals.length > 0) {
    syncNote =
      "Someone may have just signed. GoHighLevel search can lag the Waiver Signed tag by a few seconds, so recent waiver webhooks are checked directly.";
  }

  return {
    configured: true,
    searchError: search.ok ? null : search.message,
    syncNote,
    contacts: rows,
    activeAttempt: open,
  };
}

function openAttempt(attempts: FoodChallengeAttempt[], contactId?: string) {
  return (
    attempts.find((attempt) => attempt.status === "in_progress" && (!contactId || attempt.ghlContactId === contactId)) ??
    null
  );
}

export async function startFoodChallenge(input: {
  venueId: string;
  actorName: string;
  contactId: string;
  countdownMs: number;
  ghl: FoodChallengeGhlPort;
  repo: FoodChallengeRepository;
  timer: FoodChallengeTimerPort;
  now?: Date;
}): Promise<FoodChallengeCommandResult> {
  if (foodChallengeResultFromClock(true) !== null) {
    return failure("error", "The countdown must not decide the result.");
  }
  if (!input.ghl.configured) {
    return failure("unconfigured", "GoHighLevel is not connected. Set GHL_PRIVATE_TOKEN and GHL_LOCATION_ID on the server.");
  }
  const contactId = input.contactId.trim();
  if (!contactId || contactId.length > 80) return failure("invalid", "Choose a contact from the list.");
  const countdownError = validateChallengeCountdown(input.countdownMs);
  if (countdownError) return failure("invalid", countdownError);

  const loaded = await input.ghl.getContact(contactId);
  if (!loaded.ok) {
    return failure("unconfirmed", `Could not re-check this contact in GoHighLevel. Start stayed off. ${loaded.message}`);
  }
  if (!loaded.contact.tagsKnown) {
    return failure(
      "unconfirmed",
      "GoHighLevel did not include tags for this contact, so Start stayed off. Refresh and try again.",
    );
  }
  if (!contactShowsWaiverTag(loaded.contact, "direct")) {
    return failure(
      "stale_tag",
      "GoHighLevel does not currently have the Waiver Signed tag on this contact, so Start stayed off. If they just signed, wait a few seconds and refresh.",
    );
  }

  let attempts: FoodChallengeAttempt[] = [];
  try {
    attempts = await input.repo.listAttempts(input.venueId, [contactId]);
  } catch (error) {
    return storeFailure(error) ?? failure("error", "Could not load the current attempt.");
  }

  const existing = attempts.find((attempt) => attempt.ghlContactId === contactId) ?? null;
  if (existing?.status === "in_progress") {
    return {
      ok: true,
      code: "in_progress",
      message: `${existing.participantName} is already attempting the Food Challenge. The wall timer was not reset. Use Restart to start the clock over.`,
      attempt: existing,
    };
  }
  if (existing?.status === "won" || existing?.status === "lost") {
    const word = existing.status === "won" ? "Won" : "Lost";
    return failure("completed", `This contact already finished a Food Challenge (${word}). Start stays off.`, {
      attempt: existing,
    });
  }
  const busy = openAttempt(attempts);
  if (busy && busy.ghlContactId !== contactId) {
    return failure(
      "venue_busy",
      `${busy.participantName} is already attempting the Food Challenge. Finish that attempt before starting another.`,
      { attempt: busy },
    );
  }

  const now = input.now ?? new Date();
  const name = foodChallengeParticipantName(loaded.contact.name);
  const opportunity = snapshotOpportunity(loaded.contact.opportunityIds);
  const attempt: FoodChallengeAttempt = {
    id: randomUUID(),
    venueId: input.venueId,
    ghlContactId: contactId,
    participantName: name,
    email: loaded.contact.email,
    phone: loaded.contact.phone,
    status: "in_progress",
    countdownMs: input.countdownMs,
    wallLabel: foodChallengeWallLabel(name),
    timerStartedAt: null,
    resultTag: null,
    tagSyncStatus: "pending",
    tagSyncError: null,
    tagSyncedAt: null,
    ghlOpportunityId: opportunity.ghlOpportunityId,
    ghlOpportunityCount: opportunity.ghlOpportunityCount,
    startedBy: input.actorName.slice(0, 120),
    resultBy: null,
    finishedAt: null,
  };

  let inserted: Awaited<ReturnType<FoodChallengeRepository["insertAttempt"]>>;
  try {
    inserted = await input.repo.insertAttempt(attempt);
  } catch (error) {
    return storeFailure(error) ?? failure("error", "Could not save the attempt.");
  }
  if (!inserted.ok) {
    if (inserted.code === "contact_taken") {
      const again = await input.repo.getAttempt(input.venueId, attempt.id);
      const current = (await input.repo.listAttempts(input.venueId, [contactId])).find(
        (row) => row.ghlContactId === contactId,
      );
      if (current?.status === "in_progress") {
        return {
          ok: true,
          code: "duplicate",
          message: `${current.participantName} is already attempting the Food Challenge. The wall timer was not reset.`,
          attempt: current,
        };
      }
      if (current) {
        const word = current.status === "won" ? "Won" : "Lost";
        return failure("completed", `This contact already finished a Food Challenge (${word}). Start stays off.`, {
          attempt: current,
        });
      }
      return failure("duplicate", "This contact already has a Food Challenge attempt. Start stayed off.", {
        attempt: again,
      });
    }
    if (inserted.code === "venue_busy") {
      return failure("venue_busy", "Another Food Challenge is already running. Finish it before starting this one.");
    }
    return failure("error", inserted.message);
  }

  const started = await input.timer.start({ label: attempt.wallLabel, durationMs: attempt.countdownMs });
  if (!started.ok) {
    try {
      await input.repo.deleteAttempt(input.venueId, attempt.id);
    } catch {
      /* the unique row may remain; the message tells staff the wall did not start */
    }
    return failure("timer", `${started.message} The attempt was not kept.`, { timer: started.timer, serverNow: started.serverNow });
  }

  const running = { ...attempt, timerStartedAt: now.toISOString() };
  try {
    await input.repo.updateAttempt(running);
  } catch (error) {
    const stored = storeFailure(error);
    if (stored) return { ...stored, timer: started.timer, serverNow: started.serverNow };
  }
  return {
    ok: true,
    message: `${name} is on the wall with the Food Challenge timer.`,
    attempt: running,
    timer: started.timer,
    serverNow: started.serverNow,
  };
}

export function timerRestartForAttempt(attempt: FoodChallengeAttempt) {
  return { label: attempt.wallLabel, durationMs: attempt.countdownMs };
}

export async function controlFoodChallengeTimer(input: {
  venueId: string;
  action: "pause" | "resume" | "restart";
  repo: FoodChallengeRepository;
  timer: FoodChallengeTimerPort;
  now?: Date;
}): Promise<FoodChallengeCommandResult> {
  let attempts: FoodChallengeAttempt[] = [];
  try {
    attempts = await input.repo.listAttempts(input.venueId, []);
  } catch (error) {
    return storeFailure(error) ?? failure("error", "Could not load the current attempt.");
  }
  const active = openAttempt(attempts);
  if (!active) return failure("not_found", "Start a Food Challenge before using pause or restart.");

  if (input.action === "pause" || input.action === "resume") {
    const result = await input.timer.control(input.action);
    if (!result.ok) return failure("timer", result.message, { attempt: active, timer: result.timer, serverNow: result.serverNow });
    return { ok: true, message: result.message, attempt: active, timer: result.timer, serverNow: result.serverNow };
  }

  const restarted = await input.timer.start(timerRestartForAttempt(active));
  if (!restarted.ok) {
    return failure("timer", restarted.message, { attempt: active, timer: restarted.timer, serverNow: restarted.serverNow });
  }
  const next = { ...active, timerStartedAt: (input.now ?? new Date()).toISOString() };
  try {
    await input.repo.updateAttempt(next);
  } catch (error) {
    const stored = storeFailure(error);
    if (stored) return { ...stored, attempt: active, timer: restarted.timer, serverNow: restarted.serverNow };
  }
  return {
    ok: true,
    message: `Timer restarted for ${active.participantName}.`,
    attempt: next,
    timer: restarted.timer,
    serverNow: restarted.serverNow,
  };
}

type FoodChallengeWallFollowUp = "stop" | "celebrate" | "leave";

function resultWord(result: FoodChallengeResult) {
  return result === "won" ? "Won" : "Lost";
}

/**
 * Lost clears the wall immediately. The first Won replaces the countdown with
 * a one-minute celebration and leaves the timer active. A retry of the same
 * result does not restart that minute or clear it.
 */
async function applyWallFollowUp(input: {
  attempt: FoodChallengeAttempt;
  timer: FoodChallengeTimerPort;
  followUp: FoodChallengeWallFollowUp;
}): Promise<{ timer?: LedTimerSnapshot; serverNow?: string; wallNote: string | null }> {
  if (input.followUp === "leave") return { wallNote: null };
  if (input.followUp === "celebrate") {
    const shown = await input.timer.start({
      label: foodChallengeWonLabel(input.attempt.participantName),
      durationMs: LED_TIMER_WON_HOLD_MS,
    });
    if (!shown.ok) {
      return {
        timer: shown.timer,
        serverNow: shown.serverNow,
        wallNote: `The wall did not show the Won screen: ${shown.message}`,
      };
    }
    return { timer: shown.timer, serverNow: shown.serverNow, wallNote: null };
  }
  const stopped = await input.timer.control("stop");
  if (!stopped.ok) {
    return {
      timer: stopped.timer,
      serverNow: stopped.serverNow,
      wallNote: `The wall timer did not clear: ${stopped.message}`,
    };
  }
  return { timer: stopped.timer, serverNow: stopped.serverNow, wallNote: null };
}

function recordedMessage(input: {
  result: FoodChallengeResult;
  tag: string;
  name: string;
  followUp: FoodChallengeWallFollowUp;
  wallNote: string | null;
  taggedOk: boolean;
  taggedMessage: string;
}) {
  const word = resultWord(input.result);
  if (!input.taggedOk) {
    const retry = `Saved ${word} here, but GoHighLevel did not take the ${input.tag} tag. ${input.taggedMessage} You can retry. It will not start a second attempt.`;
    const extra = input.wallNote
      ? input.wallNote
      : input.followUp === "celebrate"
        ? "The wall is showing the Won screen for one minute."
        : "";
    return { ok: false as const, message: [retry, extra].filter(Boolean).join(" ") };
  }
  if (input.followUp === "leave") {
    return {
      ok: true as const,
      message: `GoHighLevel now has the ${input.tag} tag. This was the same result, not a new attempt.`,
    };
  }
  if (input.wallNote) {
    return {
      ok: true as const,
      message: `Marked ${word}. GoHighLevel has the ${input.tag} tag. ${input.wallNote}`,
    };
  }
  if (input.followUp === "celebrate") {
    return {
      ok: true as const,
      message: `Marked Won. ${input.name} stays on the wall for one minute, then it returns to ads. GoHighLevel has the ${input.tag} tag on this contact.`,
    };
  }
  return {
    ok: true as const,
    message: `Marked ${word}. GoHighLevel has the ${input.tag} tag on this contact.`,
  };
}

async function syncResultTag(input: {
  attempt: FoodChallengeAttempt;
  result: FoodChallengeResult;
  ghl: FoodChallengeGhlPort;
  repo: FoodChallengeRepository;
  timer: FoodChallengeTimerPort;
  followUp: FoodChallengeWallFollowUp;
}): Promise<FoodChallengeCommandResult> {
  const handoff = foodChallengePipelineHandoff(input.result);
  if (handoff.callsOpportunitiesApi) {
    return failure("error", "Food Challenge must not update GoHighLevel opportunities.");
  }
  const tagged = await input.ghl.addResultTag(input.attempt.ghlContactId, handoff.tag);
  const nowIso = new Date().toISOString();
  const next: FoodChallengeAttempt = tagged.ok
    ? { ...input.attempt, tagSyncStatus: "synced", tagSyncError: null, tagSyncedAt: nowIso, resultTag: handoff.tag }
    : {
        ...input.attempt,
        tagSyncStatus: "failed",
        tagSyncError: clipError(tagged.message),
        tagSyncedAt: null,
        resultTag: handoff.tag,
      };
  try {
    await input.repo.updateAttempt(next);
  } catch (error) {
    const stored = storeFailure(error);
    if (stored) return stored;
  }

  const wall = await applyWallFollowUp({ attempt: next, timer: input.timer, followUp: input.followUp });
  const recorded = recordedMessage({
    result: input.result,
    tag: handoff.tag,
    name: next.participantName,
    followUp: input.followUp,
    wallNote: wall.wallNote,
    taggedOk: tagged.ok,
    taggedMessage: tagged.ok ? "" : tagged.message,
  });
  if (!recorded.ok) {
    return failure("tag_failed", recorded.message, { attempt: next, timer: wall.timer, serverNow: wall.serverNow });
  }
  return {
    ok: true,
    message: recorded.message,
    attempt: next,
    timer: wall.timer,
    serverNow: wall.serverNow,
  };
}

export async function recordFoodChallengeResult(input: {
  venueId: string;
  attemptId: string;
  result: FoodChallengeResult;
  actorName: string;
  ghl: FoodChallengeGhlPort;
  repo: FoodChallengeRepository;
  timer: FoodChallengeTimerPort;
  now?: Date;
}): Promise<FoodChallengeCommandResult> {
  if (foodChallengeResultFromClock(true) !== null) {
    return failure("error", "The countdown must not decide the result.");
  }
  if (!input.ghl.configured) {
    return failure("unconfigured", "GoHighLevel is not connected, so the result tag cannot be saved.");
  }
  const handoff = foodChallengePipelineHandoff(input.result);
  let current: FoodChallengeAttempt | null = null;
  try {
    current = await input.repo.getAttempt(input.venueId, input.attemptId);
  } catch (error) {
    return storeFailure(error) ?? failure("error", "Could not load the attempt.");
  }
  if (!current) return failure("not_found", "That Food Challenge attempt was not found.");

  if (current.status === "won" || current.status === "lost") {
    if (current.status !== input.result) {
      const word = current.status === "won" ? "Won" : "Lost";
      return failure("duplicate", `This attempt is already marked ${word}. It was not changed.`, { attempt: current });
    }
    return syncResultTag({
      attempt: current,
      result: input.result,
      ghl: input.ghl,
      repo: input.repo,
      timer: input.timer,
      followUp: "leave",
    });
  }

  const finishedAt = (input.now ?? new Date()).toISOString();
  const claimed: FoodChallengeAttempt = {
    ...current,
    status: input.result,
    resultTag: handoff.tag,
    tagSyncStatus: "pending",
    tagSyncError: null,
    tagSyncedAt: null,
    resultBy: input.actorName.slice(0, 120),
    finishedAt,
  };
  let claim: Awaited<ReturnType<FoodChallengeRepository["claimResult"]>>;
  try {
    claim = await input.repo.claimResult(claimed);
  } catch (error) {
    return storeFailure(error) ?? failure("error", "Could not save the result.");
  }
  if (!claim.ok) {
    const latest = await input.repo.getAttempt(input.venueId, input.attemptId);
    if (latest && (latest.status === "won" || latest.status === "lost")) {
      if (latest.status !== input.result) {
        const word = latest.status === "won" ? "Won" : "Lost";
        return failure("duplicate", `This attempt is already marked ${word}. It was not changed.`, { attempt: latest });
      }
      return syncResultTag({
        attempt: latest,
        result: input.result,
        ghl: input.ghl,
        repo: input.repo,
        timer: input.timer,
        followUp: "leave",
      });
    }
    return failure("error", claim.message || "Could not save the result.");
  }

  return syncResultTag({
    attempt: claimed,
    result: input.result,
    ghl: input.ghl,
    repo: input.repo,
    timer: input.timer,
    followUp: input.result === "won" ? "celebrate" : "stop",
  });
}
