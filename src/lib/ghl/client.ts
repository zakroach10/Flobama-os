import { getGhlConfig, type GhlConfig } from "@/lib/env";

export const GHL_API_BASE = "https://services.leadconnectorhq.com";

export type GhlDeps = {
  config?: GhlConfig | null;
  fetchImpl?: typeof fetch;
};

export class GhlError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = "ghl_error") {
    super(message);
    this.name = "GhlError";
    this.status = status;
    this.code = code;
  }
}

export function ghlConfigured(config: GhlConfig | null | undefined = getGhlConfig()): config is GhlConfig {
  return Boolean(config?.token && config.locationId);
}

export function resolveGhlConfig(deps?: GhlDeps): GhlConfig | null {
  if (deps && "config" in deps) return deps.config ?? null;
  return getGhlConfig();
}

function joinUrl(path: string, searchParams?: Record<string, string | undefined>): string {
  const url = new URL(path.startsWith("http") ? path : `${GHL_API_BASE}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(searchParams ?? {})) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function jsonErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  const parts: string[] = [];

  const message = record.message ?? record.error ?? record.msg;
  if (typeof message === "string" && message.trim()) {
    parts.push(message.trim());
  } else if (message && typeof message === "object") {
    const nested = message as Record<string, unknown>;
    const nestedMessage = nested.message ?? nested.error;
    if (typeof nestedMessage === "string" && nestedMessage.trim()) parts.push(nestedMessage.trim());
  }

  const errors = record.errors ?? record.error;
  if (Array.isArray(errors)) {
    for (const item of errors) {
      if (typeof item === "string" && item.trim()) parts.push(item.trim());
      else if (item && typeof item === "object") {
        const err = item as Record<string, unknown>;
        const field = typeof err.field === "string" ? err.field : typeof err.path === "string" ? err.path : null;
        const msg = typeof err.message === "string" ? err.message : typeof err.msg === "string" ? err.msg : null;
        if (field && msg) parts.push(`${field}: ${msg}`);
        else if (msg) parts.push(msg);
      }
    }
  }

  const meta = record.meta;
  if (meta && typeof meta === "object") {
    const metaRecord = meta as Record<string, unknown>;
    const metaMessage = metaRecord.message ?? metaRecord.error;
    if (typeof metaMessage === "string" && metaMessage.trim()) parts.push(metaMessage.trim());
  }

  if (parts.length > 0) return [...new Set(parts)].join(" · ");
  return fallback;
}

export type GhlRequestInit = {
  method?: string;
  body?: unknown;
  searchParams?: Record<string, string | undefined>;
  timeoutMs?: number;
  /** Overrides GHL_API_VERSION for this call. Food Challenge contacts use v3. */
  version?: string;
};

export async function ghlFetch<T>(path: string, init: GhlRequestInit = {}, deps?: GhlDeps): Promise<T> {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) {
    throw new GhlError("GoHighLevel is not configured.", 0, "unconfigured");
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = init.timeoutMs ?? 15_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${config.token}`,
    Version: init.version ?? config.apiVersion,
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";

  try {
    const response = await fetchImpl(joinUrl(path, init.searchParams), {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
      cache: "no-store",
    });

    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = { message: text.slice(0, 240) };
      }
    }

    if (!response.ok) {
      throw new GhlError(
        jsonErrorMessage(payload, `GoHighLevel request failed (${response.status}).`),
        response.status,
        "http_error",
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof GhlError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new GhlError("GoHighLevel request timed out.", 0, "timeout");
    }
    throw new GhlError("Could not reach GoHighLevel.", 0, "network");
  } finally {
    clearTimeout(timer);
  }
}

export async function listObjectSchemas(deps?: GhlDeps): Promise<unknown> {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) return { objects: [] };
  return ghlFetch("/objects/", { searchParams: { locationId: config.locationId } }, { ...deps, config });
}

export async function getObjectSchema(schemaKey: string, deps?: GhlDeps): Promise<unknown> {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) return null;
  return ghlFetch(`/objects/${encodeURIComponent(schemaKey)}`, { searchParams: { locationId: config.locationId } }, { ...deps, config });
}

export async function searchRecords(
  schemaKey: string,
  body: { locationId: string; page: number; pageLimit: number; query: string },
  deps?: GhlDeps,
): Promise<unknown> {
  return ghlFetch(`/objects/${encodeURIComponent(schemaKey)}/records/search`, { method: "POST", body }, deps);
}

export async function getRecord(schemaKey: string, recordId: string, deps?: GhlDeps): Promise<unknown> {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) return null;
  return ghlFetch(
    `/objects/${encodeURIComponent(schemaKey)}/records/${encodeURIComponent(recordId)}`,
    { searchParams: { locationId: config.locationId } },
    { ...deps, config },
  );
}

export async function updateRecord(
  schemaKey: string,
  recordId: string,
  properties: Record<string, string>,
  deps?: GhlDeps,
): Promise<unknown> {
  const config = resolveGhlConfig(deps);
  if (!ghlConfigured(config)) {
    throw new GhlError("GoHighLevel is not configured.", 0, "unconfigured");
  }
  return ghlFetch(
    `/objects/${encodeURIComponent(schemaKey)}/records/${encodeURIComponent(recordId)}`,
    {
      method: "PUT",
      body: { locationId: config.locationId, properties },
    },
    { ...deps, config },
  );
}

export async function listRecordRelationsPage(
  recordId: string,
  params: { locationId: string; skip: number; limit: number },
  deps?: GhlDeps,
): Promise<unknown> {
  return ghlFetch(
    `/associations/relations/${encodeURIComponent(recordId)}`,
    {
      searchParams: {
        locationId: params.locationId,
        skip: String(params.skip),
        limit: String(params.limit),
      },
    },
    deps,
  );
}

export async function getContactById(contactId: string, deps?: GhlDeps): Promise<unknown> {
  return ghlFetch(`/contacts/${encodeURIComponent(contactId)}`, {}, deps);
}
