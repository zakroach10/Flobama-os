import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SERVER_STATION_STAFF_COOKIE } from "@/lib/constants";

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Same-origin requests only." }, { status: 403 });
  const client = await createServerSupabaseClient();
  if (!client) return NextResponse.json({ error: "Authentication is unavailable." }, { status: 503 });
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) return NextResponse.json({ error: "Could not sign out. Retry." }, { status: 503 });
  (await cookies()).delete(SERVER_STATION_STAFF_COOKIE);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
