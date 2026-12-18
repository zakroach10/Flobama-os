import { AsyncLocalStorage } from "node:async_hooks";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getPublicSupabaseEnv } from "@/lib/env";

// A desktop bearer is scoped to one explicit API request. Never install a
// process-global session or a service-role credential on a desktop.
const requestToken = new AsyncLocalStorage<string>();
export const desktopAccessToken = () => requestToken.getStore();
export function withDesktopAccessToken<T>(token: string, fn: () => T): T {
  return requestToken.run(token, fn);
}
export function desktopBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header || header.length > 8192) return null;
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header);
  return match?.[1] ?? null;
}
export function createNativeSupabaseClient(token?: string) {
  const env = getPublicSupabaseEnv();
  if (!env) return null;
  return createClient<Database>(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
}
