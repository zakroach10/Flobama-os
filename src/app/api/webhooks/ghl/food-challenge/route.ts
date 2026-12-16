import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import { createFoodChallengeRepository, FoodChallengeStoreError } from "@/lib/food-challenge/store";
import {
  foodChallengeWebhookAuthorized,
  foodChallengeWebhookSecret,
  parseWaiverSignedWebhook,
} from "@/lib/food-challenge/webhook";
import { getGhlConfig } from "@/lib/env";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = foodChallengeWebhookSecret();
  if (!foodChallengeWebhookAuthorized(request.headers.get("x-flobama-webhook-secret"), secret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Webhook body must be JSON." }, { status: 400 });
  }

  const parsed = parseWaiverSignedWebhook(payload, getGhlConfig()?.locationId ?? null);
  if (!parsed.ok) return Response.json({ error: parsed.message }, { status: parsed.status });

  const db = createServiceRoleClient();
  if (!db) return Response.json({ error: "Attempt storage is not configured." }, { status: 503 });

  try {
    await createFoodChallengeRepository(db).upsertSignal(FLO_BAMA_VENUE_ID, {
      ...parsed.signal,
      receivedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof FoodChallengeStoreError ? error.message : "Could not store the waiver signal.";
    const status = error instanceof FoodChallengeStoreError && error.missingTable ? 503 : 500;
    return Response.json({ error: message }, { status });
  }

  return Response.json({ received: true });
}
