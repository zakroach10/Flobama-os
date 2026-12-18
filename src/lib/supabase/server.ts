import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createNativeSupabaseClient, desktopAccessToken } from "@/lib/auth/desktop-request";
import { withPersistentAuthCookieOptions } from "@/lib/auth/session-cookies";
import { getPublicSupabaseEnv } from "@/lib/env";
import type { Database } from "@/lib/database.types";

export async function createServerSupabaseClient() {
  const bearer = desktopAccessToken();
  if (bearer) return createNativeSupabaseClient(bearer);
  const env = getPublicSupabaseEnv();
  if (!env) return null;

  const cookieStore = await cookies();

  return createServerClient<Database>(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, withPersistentAuthCookieOptions(options));
          });
        } catch {
          // Called from a Server Component; proxy handles refresh.
        }
      },
    },
  });
}
