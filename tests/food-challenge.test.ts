import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/webhooks/ghl/food-challenge/route";
import { foodChallengeStartEligibility } from "@/lib/food-challenge/eligibility";
import {
  addFoodChallengeTag,
  getFoodChallengeContact,
  searchWaiverSignedContacts,
  waiverSignedSearchBody,
  type FoodChallengeContact,
} from "@/lib/food-challenge/ghl";
import {
  FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS,
  FOOD_CHALLENGE_WALL_PHRASE,
  foodChallengeCountdownFields,
  foodChallengeWallLabel,
  foodChallengeWonLabel,
} from "@/lib/food-challenge/label";
import { foodChallengePipelineHandoff, snapshotOpportunity } from "@/lib/food-challenge/pipeline";
import {
  controlFoodChallengeTimer,
  listFoodChallengeBoard,
  recordFoodChallengeResult,
  startFoodChallenge,
  timerRestartForAttempt,
  validateChallengeCountdown,
  type FoodChallengeAttempt,
  type FoodChallengeGhlPort,
  type FoodChallengeRepository,
  type FoodChallengeTimerPort,
  type WaiverSignal,
} from "@/lib/food-challenge/service";
import { classifyFoodChallengeUniqueViolation } from "@/lib/food-challenge/store";
import {
  CHALLENGE_LOST_TAG,
  CHALLENGE_WON_TAG,
  foodChallengeResultFromClock,
  WAIVER_SIGNED_TAG,
} from "@/lib/food-challenge/tags";
import {
  foodChallengeWebhookAuthorized,
  parseWaiverSignedWebhook,
} from "@/lib/food-challenge/webhook";
import type { GhlDeps } from "@/lib/ghl/client";
import { menuKeyForServerStationPath } from "@/lib/server-station/features";
import { LED_TIMER_WON_HOLD_MS, isLedTimerWonHold, ledTimerShouldReturnToHouse } from "@/lib/screens/led-timer";

const VENUE = "11111111-1111-4111-8111-111111111111";

function contact(overrides: Partial<FoodChallengeContact> = {}): FoodChallengeContact {
  return {
    id: "contact_alex",
    name: "Alex Rivera",
    email: "alex@example.com",
    phone: "+12055550100",
    tags: [WAIVER_SIGNED_TAG],
    tagsKnown: true,
    opportunityIds: ["opp_1"],
    locationId: "loc_1",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function deps(fetchImpl: typeof fetch): GhlDeps {
  return {
    config: {
      token: "pit_test",
      locationId: "loc_1",
      apiVersion: "2021-07-28",
      objectKeys: {},
    },
    fetchImpl,
  };
}

type GhlCall = { url: string; method: string; version: string | null; authorization: string | null; body: unknown };

function memoryRepo(seed: FoodChallengeAttempt[] = []) {
  const attempts = seed.map((attempt) => ({ ...attempt }));
  const signals: WaiverSignal[] = [];
  const repo: FoodChallengeRepository = {
    async listAttempts(venueId, contactIds) {
      const ids = new Set(contactIds);
      return attempts.filter(
        (attempt) => attempt.venueId === venueId && (attempt.status === "in_progress" || ids.has(attempt.ghlContactId)),
      );
    },
    async getAttempt(venueId, id) {
      return attempts.find((attempt) => attempt.venueId === venueId && attempt.id === id) ?? null;
    },
    async insertAttempt(attempt) {
      if (attempts.some((row) => row.venueId === attempt.venueId && row.ghlContactId === attempt.ghlContactId)) {
        return {
          ok: false,
          code: "contact_taken",
          message: 'duplicate key value violates unique constraint "food_challenge_attempts_one_per_contact"',
        };
      }
      if (
        attempt.status === "in_progress" &&
        attempts.some((row) => row.venueId === attempt.venueId && row.status === "in_progress")
      ) {
        return {
          ok: false,
          code: "venue_busy",
          message: 'duplicate key value violates unique constraint "food_challenge_attempts_one_open_per_venue"',
        };
      }
      attempts.push({ ...attempt });
      return { ok: true };
    },
    async updateAttempt(attempt) {
      const index = attempts.findIndex((row) => row.id === attempt.id);
      if (index >= 0) attempts[index] = { ...attempt };
    },
    async claimResult(attempt) {
      const index = attempts.findIndex(
        (row) => row.id === attempt.id && row.venueId === attempt.venueId && row.status === "in_progress",
      );
      if (index < 0) return { ok: false, code: "not_in_progress", message: "Already recorded." };
      attempts[index] = { ...attempt };
      return { ok: true };
    },
    async deleteAttempt(venueId, id) {
      const index = attempts.findIndex((row) => row.id === id && row.venueId === venueId);
      if (index >= 0) attempts.splice(index, 1);
    },
    async listRecentSignals() {
      return signals.map((signal) => ({ ...signal }));
    },
    async upsertSignal(_venueId, signal) {
      const index = signals.findIndex((row) => row.ghlContactId === signal.ghlContactId);
      if (index >= 0) signals[index] = { ...signal };
      else signals.push({ ...signal });
    },
  };
  return { repo, attempts, signals };
}

function ghlHarness(options: {
  search?: FoodChallengeContact[];
  searchError?: string;
  total?: number | null;
  contacts?: Record<string, FoodChallengeContact | "error">;
  failTag?: boolean;
}) {
  const calls: string[] = [];
  const port: FoodChallengeGhlPort = {
    configured: true,
    async searchWaiverSigned() {
      calls.push("search");
      if (options.searchError) return { ok: false, message: options.searchError };
      const contacts = options.search ?? [];
      return { ok: true, contacts, total: options.total === undefined ? contacts.length : options.total };
    },
    async getContact(contactId) {
      calls.push(`get:${contactId}`);
      const found = options.contacts?.[contactId];
      if (!found || found === "error") return { ok: false, message: "GoHighLevel request timed out." };
      return { ok: true, contact: found };
    },
    async addResultTag(contactId, tag) {
      calls.push(`tag:${contactId}:${tag}`);
      if (calls.some((call) => call.startsWith("opportunit"))) {
        throw new Error("opportunities API was called");
      }
      if (options.failTag) return { ok: false, message: "GoHighLevel request failed (500)." };
      return { ok: true };
    },
  };
  return { port, calls };
}

function timerHarness(failStart: boolean | "celebration" = false) {
  const starts: Array<{ label: string; durationMs: number }> = [];
  const controls: string[] = [];
  const port: FoodChallengeTimerPort = {
    async start(input) {
      starts.push(input);
      const fail = failStart === true || (failStart === "celebration" && starts.length > 1);
      if (fail) return { ok: false, message: "Apply the timer SQL, then try again." };
      return { ok: true, message: "Countdown is on the wall.", serverNow: "2026-12-16T21:00:00.000Z" };
    },
    async control(action) {
      controls.push(action);
      return { ok: true, message: action === "pause" ? "Timer paused." : "Timer is off the wall.", serverNow: "2026-12-16T21:00:00.000Z" };
    },
  };
  return { port, starts, controls };
}

const originalWebhookSecret = process.env.GHL_FOOD_CHALLENGE_WEBHOOK_SECRET;

afterEach(() => {
  if (originalWebhookSecret === undefined) delete process.env.GHL_FOOD_CHALLENGE_WEBHOOK_SECRET;
  else process.env.GHL_FOOD_CHALLENGE_WEBHOOK_SECRET = originalWebhookSecret;
});

describe("Food Challenge eligibility", () => {
  it("enables Start only when the waiver tag is confirmed and the contact is free", () => {
    expect(
      foodChallengeStartEligibility({
        hasWaiverTag: true,
        tagConfirmed: true,
        contactId: "contact_alex",
        attemptStatus: null,
        openContactId: null,
      }).start,
    ).toBe(true);
    expect(
      foodChallengeStartEligibility({
        hasWaiverTag: false,
        tagConfirmed: true,
        contactId: "contact_alex",
        attemptStatus: null,
        openContactId: null,
      }),
    ).toEqual({ start: false, reason: "missing_tag" });
    expect(
      foodChallengeStartEligibility({
        hasWaiverTag: true,
        tagConfirmed: false,
        contactId: "contact_alex",
        attemptStatus: null,
        openContactId: null,
      }),
    ).toEqual({ start: false, reason: "unconfirmed" });
    expect(
      foodChallengeStartEligibility({
        hasWaiverTag: true,
        tagConfirmed: true,
        contactId: "contact_alex",
        attemptStatus: "in_progress",
        openContactId: "contact_alex",
      }),
    ).toEqual({ start: false, reason: "in_progress" });
    expect(
      foodChallengeStartEligibility({
        hasWaiverTag: true,
        tagConfirmed: true,
        contactId: "contact_alex",
        attemptStatus: "won",
        openContactId: null,
      }),
    ).toEqual({ start: false, reason: "completed" });
    expect(
      foodChallengeStartEligibility({
        hasWaiverTag: true,
        tagConfirmed: true,
        contactId: "contact_alex",
        attemptStatus: null,
        openContactId: "contact_other",
      }),
    ).toEqual({ start: false, reason: "venue_busy" });
  });

  it("keeps a long wall message inside the existing timer label", () => {
    const label = foodChallengeWallLabel("Alexandria Montgomery-Rivera the Third");
    expect(label.length).toBeLessThanOrEqual(80);
    expect(label).toContain(FOOD_CHALLENGE_WALL_PHRASE);
    expect(foodChallengeWallLabel("Alex Rivera")).toBe(`Alex Rivera ${FOOD_CHALLENGE_WALL_PHRASE}`);
    const wonLabel = foodChallengeWonLabel("Alexandria Montgomery-Rivera the Third");
    expect(wonLabel.length).toBeLessThanOrEqual(80);
    expect(wonLabel).toContain("won the FloBama Food Challenge");
    expect(foodChallengeWonLabel("Alex Rivera")).toBe("Alex Rivera won the FloBama Food Challenge");
  });

  it("never decides Won or Lost from the clock", () => {
    expect(foodChallengeResultFromClock(true)).toBeNull();
    expect(foodChallengeResultFromClock(false)).toBeNull();
  });

  it("maps the Food Challenge screen into Server Station", () => {
    expect(menuKeyForServerStationPath("/server/food-challenge")).toBe("food_challenge");
  });
});

describe("Food Challenge GoHighLevel calls", () => {
  it("searches Waiver Signed contacts and adds a result tag by name on the contacts API", async () => {
    const calls: GhlCall[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        version: headers.get("Version"),
        authorization: headers.get("Authorization"),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (String(url).includes("/tags")) {
        return jsonResponse({ tags: ["challenge won"], tagsAdded: ["challenge won"] }, 201);
      }
      if (String(url).includes("/contacts/search")) {
        return jsonResponse({
          contacts: [{ id: "contact_alex", firstName: "Alex", lastName: "Rivera", tags: ["waiver signed"], locationId: "loc_1" }],
          total: 1,
        });
      }
      return jsonResponse({
        contact: {
          id: "contact_alex",
          firstName: "Alex",
          tags: ["Waiver Signed"],
          locationId: "loc_1",
          opportunities: [{ id: "opp_1", pipeline_id: "pipe_unknown" }],
        },
      });
    };
    const client = deps(fetchImpl);
    const searched = await searchWaiverSignedContacts("Alex", client);
    const loaded = await getFoodChallengeContact("contact_alex", client);
    const tagged = await addFoodChallengeTag("contact_alex", CHALLENGE_WON_TAG, client);

    expect(searched.ok).toBe(true);
    expect(loaded.ok && loaded.contact.opportunityIds).toEqual(["opp_1"]);
    expect(tagged.ok).toBe(true);
    expect(calls.map((call) => call.version)).toEqual(["v3", "v3", "v3"]);
    expect(calls.every((call) => call.authorization === "Bearer pit_test")).toBe(true);
    expect(calls.every((call) => !call.url.includes("opportunit"))).toBe(true);
    expect(calls[0]?.url).toContain("/contacts/search");
    expect(calls[0]?.body).toEqual(waiverSignedSearchBody("loc_1", "Alex"));
    expect(calls[2]?.method).toBe("POST");
    expect(calls[2]?.url).toContain("/contacts/contact_alex/tags");
    expect(calls[2]?.body).toEqual({ tags: [CHALLENGE_WON_TAG] });
  });

  it("does not call GoHighLevel when it is not configured, and hides the token from errors", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return jsonResponse({ message: "nope" }, 500);
    };
    const missing = await searchWaiverSignedContacts("", { config: null, fetchImpl });
    expect(missing.ok).toBe(false);
    expect(called).toBe(false);

    const failed = await addFoodChallengeTag("contact_alex", CHALLENGE_LOST_TAG, deps(fetchImpl));
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.message).not.toContain("pit_test");
  });
});

describe("Food Challenge pipeline handoff", () => {
  it("moves Challenge Lost in GoHighLevel and leaves Challenge Won unconfigured", () => {
    const lost = foodChallengePipelineHandoff("lost");
    const won = foodChallengePipelineHandoff("won");
    expect(lost.tag).toBe(CHALLENGE_LOST_TAG);
    expect(lost.nextStep).toBe("move_to_stage");
    expect(lost.stageName).toBe("Challenge Lost");
    expect(lost.callsOpportunitiesApi).toBe(false);
    expect(lost.osAction).toBe("add_contact_tag");
    expect(won.tag).toBe(CHALLENGE_WON_TAG);
    expect(won.nextStep).toBe("unconfigured");
    expect(won.stageName).toBeNull();
    expect(won.callsOpportunitiesApi).toBe(false);
    expect(snapshotOpportunity(["opp_1"])).toEqual({ ghlOpportunityId: "opp_1", ghlOpportunityCount: 1 });
    expect(snapshotOpportunity(["opp_1", "opp_2"])).toEqual({ ghlOpportunityId: null, ghlOpportunityCount: 2 });
  });

  it("recognizes the database unique guards", () => {
    expect(
      classifyFoodChallengeUniqueViolation(
        'duplicate key value violates unique constraint "food_challenge_attempts_one_per_contact"',
        "23505",
      ),
    ).toBe("contact_taken");
    expect(
      classifyFoodChallengeUniqueViolation(
        'duplicate key value violates unique constraint "food_challenge_attempts_one_open_per_venue"',
        "23505",
      ),
    ).toBe("venue_busy");
    expect(classifyFoodChallengeUniqueViolation("permission denied", "42501")).toBeNull();
  });
});

describe("Food Challenge start, timer, and results", () => {
  it("lists a tagged contact as ready and blocks everyone else", async () => {
    const { repo, signals } = memoryRepo();
    signals.push({
      ghlContactId: "contact_new",
      participantName: "New Guest",
      email: null,
      phone: null,
      receivedAt: new Date().toISOString(),
    });
    signals.push({
      ghlContactId: "contact_stale",
      participantName: "Stale Guest",
      email: null,
      phone: null,
      receivedAt: new Date().toISOString(),
    });
    const { port } = ghlHarness({
      search: [contact(), contact({ id: "contact_done", name: "Done Guest", opportunityIds: [] })],
      contacts: {
        contact_new: contact({ id: "contact_new", name: "New Guest", tags: ["waiver signed"], opportunityIds: [] }),
        contact_stale: contact({ id: "contact_stale", name: "Stale Guest", tags: [], opportunityIds: [] }),
      },
    });
    await repo.insertAttempt({
      id: "attempt_done",
      venueId: VENUE,
      ghlContactId: "contact_done",
      participantName: "Done Guest",
      email: null,
      phone: null,
      status: "lost",
      countdownMs: 60_000,
      wallLabel: foodChallengeWallLabel("Done Guest"),
      timerStartedAt: "2026-12-16T20:00:00.000Z",
      resultTag: CHALLENGE_LOST_TAG,
      tagSyncStatus: "synced",
      tagSyncError: null,
      tagSyncedAt: "2026-12-16T20:10:00.000Z",
      ghlOpportunityId: null,
      ghlOpportunityCount: 0,
      startedBy: "Sam",
      resultBy: "Sam",
      finishedAt: "2026-12-16T20:10:00.000Z",
    });
    const board = await listFoodChallengeBoard({ venueId: VENUE, ghl: port, repo, nowMs: Date.now() });
    const byId = new Map(board.contacts.map((row) => [row.contactId, row]));
    expect(byId.get("contact_alex")?.startEnabled).toBe(true);
    expect(byId.get("contact_done")?.startEnabled).toBe(false);
    expect(byId.get("contact_done")?.blockedReason).toBe("completed");
    expect(byId.get("contact_new")?.startEnabled).toBe(true);
    expect(byId.get("contact_new")?.source).toBe("webhook");
    expect(byId.get("contact_stale")?.startEnabled).toBe(false);
    expect(byId.get("contact_stale")?.blockedReason).toBe("missing_tag");
  });

  it("shows a failed tag check and a failed search without enabling Start", async () => {
    const { repo, signals } = memoryRepo();
    signals.push({
      ghlContactId: "contact_new",
      participantName: "New Guest",
      email: null,
      phone: null,
      receivedAt: new Date().toISOString(),
    });
    const { port } = ghlHarness({
      searchError: "GoHighLevel request timed out.",
      contacts: { contact_new: "error" },
    });
    const board = await listFoodChallengeBoard({ venueId: VENUE, ghl: port, repo, nowMs: Date.now() });
    expect(board.searchError).toMatch(/timed out/);
    expect(board.syncNote).toMatch(/webhook/i);
    expect(board.contacts[0]?.startEnabled).toBe(false);
    expect(board.contacts[0]?.confirmError).toMatch(/timed out/);
  });

  it("starts the existing countdown for an eligible contact and stores one opportunity", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness();
    const result = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 5 * 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(result.ok).toBe(true);
    expect(timer.starts).toEqual([
      { label: `Alex Rivera ${FOOD_CHALLENGE_WALL_PHRASE}`, durationMs: 300_000 },
    ]);
    expect(timer.controls).toEqual([]);
    expect(ghl.calls.filter((call) => call.startsWith("tag:") || call.includes("opportunit"))).toEqual([]);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.status).toBe("in_progress");
    expect(attempts[0]?.ghlOpportunityId).toBe("opp_1");
    expect(attempts[0]?.ghlOpportunityCount).toBe(1);
  });

  it("records several opportunities without choosing one or calling the opportunities API", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({
      contacts: { contact_alex: contact({ opportunityIds: ["opp_1", "opp_2"] }) },
    });
    const timer = timerHarness();
    const result = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(result.ok).toBe(true);
    expect(attempts[0]?.ghlOpportunityId).toBeNull();
    expect(attempts[0]?.ghlOpportunityCount).toBe(2);
    expect(ghl.calls.some((call) => call.includes("opportunit"))).toBe(false);
  });

  it("refuses Start when the tag is gone or the contact cannot be re-checked", async () => {
    const stale = memoryRepo();
    const staleGhl = ghlHarness({
      contacts: { contact_alex: contact({ tags: ["something else"] }) },
    });
    const staleTimer = timerHarness();
    const staleResult = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: staleGhl.port,
      repo: stale.repo,
      timer: staleTimer.port,
    });
    expect(staleResult.ok).toBe(false);
    expect(staleResult.code).toBe("stale_tag");
    expect(staleTimer.starts).toHaveLength(0);
    expect(stale.attempts).toHaveLength(0);

    const failed = memoryRepo();
    const failedGhl = ghlHarness({ contacts: { contact_alex: "error" } });
    const failedTimer = timerHarness();
    const failedResult = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: failedGhl.port,
      repo: failed.repo,
      timer: failedTimer.port,
    });
    expect(failedResult.code).toBe("unconfirmed");
    expect(failedTimer.starts).toHaveLength(0);
  });

  it("does not reset the timer or create a second attempt when Start is pressed again", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness();
    await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    const again = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(again.ok).toBe(true);
    expect(again.code).toBe("in_progress");
    expect(timer.starts).toHaveLength(1);
    expect(attempts).toHaveLength(1);
  });

  it("pauses and restarts through the existing timer without a new attempt", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness();
    await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 90_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    const attempt = attempts[0]!;
    expect(timerRestartForAttempt(attempt)).toEqual({ label: attempt.wallLabel, durationMs: 90_000 });
    const paused = await controlFoodChallengeTimer({
      venueId: VENUE,
      action: "pause",
      repo,
      timer: timer.port,
    });
    const restarted = await controlFoodChallengeTimer({
      venueId: VENUE,
      action: "restart",
      repo,
      timer: timer.port,
    });
    expect(paused.ok).toBe(true);
    expect(restarted.ok).toBe(true);
    expect(timer.controls).toEqual(["pause"]);
    expect(timer.starts).toHaveLength(2);
    expect(timer.starts[1]).toEqual({ label: attempt.wallLabel, durationMs: 90_000 });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.status).toBe("in_progress");
    expect(ghl.calls.filter((call) => call.startsWith("tag:"))).toEqual([]);

    const missing = await controlFoodChallengeTimer({
      venueId: "other-venue",
      action: "pause",
      repo,
      timer: timer.port,
    });
    expect(missing.ok).toBe(false);
  });

  it("tags Challenge Won and Challenge Lost once, and retries a failed tag on the same attempt", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() }, failTag: true });
    const timer = timerHarness();
    const started = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(started.attempt?.id).toBeTruthy();
    const won = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "won",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(won.ok).toBe(false);
    expect(won.code).toBe("tag_failed");
    expect(won.message).toContain("one minute");
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.status).toBe("won");
    expect(attempts[0]?.resultTag).toBe(CHALLENGE_WON_TAG);
    expect(attempts[0]?.tagSyncStatus).toBe("failed");
    expect(timer.controls).toEqual([]);
    expect(timer.starts[1]).toEqual({
      label: foodChallengeWonLabel("Alex Rivera"),
      durationMs: LED_TIMER_WON_HOLD_MS,
    });
    expect(ghl.calls.filter((call) => call.startsWith("tag:"))).toEqual([`tag:contact_alex:${CHALLENGE_WON_TAG}`]);

    ghl.port.addResultTag = async (contactId, tag) => {
      ghl.calls.push(`tag:${contactId}:${tag}`);
      return { ok: true };
    };
    const retried = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "won",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(retried.ok).toBe(true);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.tagSyncStatus).toBe("synced");
    expect(timer.controls).toEqual([]);
    expect(timer.starts).toHaveLength(2);
    expect(ghl.calls.filter((call) => call.startsWith("tag:"))).toEqual([
      `tag:contact_alex:${CHALLENGE_WON_TAG}`,
      `tag:contact_alex:${CHALLENGE_WON_TAG}`,
    ]);

    const opposite = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "lost",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(opposite.ok).toBe(false);
    expect(opposite.code).toBe("duplicate");
    expect(attempts[0]?.resultTag).toBe(CHALLENGE_WON_TAG);
    expect(ghl.calls.filter((call) => call.includes(CHALLENGE_LOST_TAG))).toEqual([]);
  });

  it("records Challenge Lost on its own attempt and does not call the opportunities API", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({
      contacts: { contact_blair: contact({ id: "contact_blair", name: "Blair", opportunityIds: [] }) },
    });
    const timer = timerHarness();
    const started = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_blair",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    const lost = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "lost",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(lost.ok).toBe(true);
    expect(lost.message).toContain(CHALLENGE_LOST_TAG);
    expect(lost.message).not.toContain("one minute");
    expect(attempts[0]?.status).toBe("lost");
    expect(attempts[0]?.resultTag).toBe(CHALLENGE_LOST_TAG);
    expect(timer.controls).toEqual(["stop"]);
    expect(timer.starts).toHaveLength(1);
    expect(ghl.calls.some((call) => call.includes("opportunit"))).toBe(false);
    expect(foodChallengePipelineHandoff("lost").callsOpportunitiesApi).toBe(false);
  });

  it("drops the attempt when the wall timer cannot start", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness(true);
    const result = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("timer");
    expect(attempts).toHaveLength(0);
  });

  it("defaults the countdown to 30:00 and starts only when Start is called", async () => {
    expect(FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS).toBe(1_800_000);
    expect(foodChallengeCountdownFields()).toEqual({ minutes: "30", seconds: "0", durationMs: 1_800_000 });
    expect(validateChallengeCountdown(FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS)).toBeNull();
    const screen = readFileSync(
      path.join(process.cwd(), "src/components/server-station/food-challenge-controls.tsx"),
      "utf8",
    );
    expect(screen).toContain("useState(() => foodChallengeCountdownFields().minutes)");
    expect(screen).toContain("useState(() => foodChallengeCountdownFields().seconds)");

    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness();
    expect(timer.starts).toEqual([]);
    const started = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: foodChallengeCountdownFields().durationMs,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(started.ok).toBe(true);
    expect(timer.starts).toEqual([
      { label: foodChallengeWallLabel("Alex Rivera"), durationMs: FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS },
    ]);
    expect(attempts[0]?.status).toBe("in_progress");

    const paused = await controlFoodChallengeTimer({ venueId: VENUE, action: "pause", repo, timer: timer.port });
    const resumed = await controlFoodChallengeTimer({ venueId: VENUE, action: "resume", repo, timer: timer.port });
    const restarted = await controlFoodChallengeTimer({ venueId: VENUE, action: "restart", repo, timer: timer.port });
    expect(paused.ok && resumed.ok && restarted.ok).toBe(true);
    expect(timer.controls).toEqual(["pause", "resume"]);
    expect(timer.starts[1]).toEqual({
      label: foodChallengeWallLabel("Alex Rivera"),
      durationMs: FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS,
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.status).toBe("in_progress");
    expect(ghl.calls.filter((call) => call.startsWith("tag:"))).toEqual([]);
  });

  it("holds a Won screen for 60 seconds and does not restart it when the tag is retried", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness();
    const started = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    const wonAt = Date.parse("2026-12-16T18:00:00.000Z");
    const won = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "won",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
      now: new Date(wonAt),
    });
    expect(won.ok).toBe(true);
    expect(won.message).toContain("one minute");
    expect(won.message).toContain(CHALLENGE_WON_TAG);
    expect(timer.controls).toEqual([]);
    const celebration = timer.starts[1];
    expect(celebration).toEqual({
      label: foodChallengeWonLabel("Alex Rivera"),
      durationMs: LED_TIMER_WON_HOLD_MS,
    });
    const hold = {
      active: true,
      mode: "countdown" as const,
      label: celebration!.label,
      durationMs: celebration!.durationMs,
      startedAt: new Date(wonAt).toISOString(),
      accumulatedPausedMs: 0,
      pausedAt: null,
      updatedAt: new Date(wonAt).toISOString(),
    };
    expect(isLedTimerWonHold(hold)).toBe(true);
    expect(ledTimerShouldReturnToHouse(hold, wonAt + LED_TIMER_WON_HOLD_MS - 1)).toBe(false);
    expect(ledTimerShouldReturnToHouse(hold, wonAt + LED_TIMER_WON_HOLD_MS)).toBe(true);
    expect(attempts[0]?.status).toBe("won");

    const retried = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "won",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(retried.ok).toBe(true);
    expect(timer.starts).toHaveLength(2);
    expect(timer.controls).toEqual([]);
  });

  it("still marks Won when the celebration cannot be written, and does not stop the wall on that failure", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_alex: contact() } });
    const timer = timerHarness("celebration");
    const started = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_alex",
      countdownMs: 60_000,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    const won = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "won",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(won.ok).toBe(true);
    expect(won.message).toContain("did not show the Won screen");
    expect(attempts[0]?.status).toBe("won");
    expect(timer.controls).toEqual([]);
  });

  it("clears the wall immediately when Lost is saved, including when the tag fails", async () => {
    const { repo, attempts } = memoryRepo();
    const ghl = ghlHarness({ contacts: { contact_blair: contact({ id: "contact_blair", name: "Blair" }) }, failTag: true });
    const timer = timerHarness();
    const started = await startFoodChallenge({
      venueId: VENUE,
      actorName: "Sam",
      contactId: "contact_blair",
      countdownMs: FOOD_CHALLENGE_DEFAULT_COUNTDOWN_MS,
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    const lost = await recordFoodChallengeResult({
      venueId: VENUE,
      attemptId: started.attempt!.id,
      result: "lost",
      actorName: "Sam",
      ghl: ghl.port,
      repo,
      timer: timer.port,
    });
    expect(lost.ok).toBe(false);
    expect(lost.code).toBe("tag_failed");
    expect(lost.message).not.toContain("one minute");
    expect(attempts[0]?.status).toBe("lost");
    expect(timer.controls).toEqual(["stop"]);
    expect(timer.starts).toHaveLength(1);
  });
});

describe("Food Challenge waiver webhook", () => {
  it("rejects a missing secret and a mismatched location, and accepts the documented body", async () => {
    expect(foodChallengeWebhookAuthorized(null, "secret")).toBe(false);
    expect(foodChallengeWebhookAuthorized("secret", null)).toBe(false);
    expect(foodChallengeWebhookAuthorized("nope", "secret")).toBe(false);
    expect(foodChallengeWebhookAuthorized("secret", "secret")).toBe(true);

    const wrongLocation = parseWaiverSignedWebhook(
      { contact_id: "contact_alex", location_id: "somewhere-else", tags: [WAIVER_SIGNED_TAG] },
      "loc_1",
    );
    expect(wrongLocation.ok).toBe(false);

    const parsed = parseWaiverSignedWebhook(
      {
        contact_id: "contact_alex",
        location_id: "loc_1",
        first_name: "Alex",
        last_name: "Rivera",
        email: "alex@example.com",
        phone: "+12055550100",
        tags: "Waiver Signed, newsletter",
      },
      "loc_1",
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.signal.ghlContactId).toBe("contact_alex");
      expect(parsed.signal.participantName).toBe("Alex Rivera");
    }

    process.env.GHL_FOOD_CHALLENGE_WEBHOOK_SECRET = "webhook-secret";
    const denied = await POST(
      new Request("https://admin.flobamadowntown.com/api/webhooks/ghl/food-challenge", {
        method: "POST",
        body: JSON.stringify({ contact_id: "contact_alex" }),
      }),
    );
    expect(denied.status).toBe(401);

    const accepted = await POST(
      new Request("https://admin.flobamadowntown.com/api/webhooks/ghl/food-challenge", {
        method: "POST",
        headers: { "content-type": "application/json", "x-flobama-webhook-secret": "webhook-secret" },
        body: JSON.stringify({ contact_id: "contact_alex", first_name: "Alex", tags: [WAIVER_SIGNED_TAG] }),
      }),
    );
    expect(accepted.status).toBe(503);
    const body = (await accepted.json()) as { error?: string };
    expect(body.error ?? "").not.toContain("webhook-secret");
    expect(body.error ?? "").not.toContain("pit_");
  });
});
