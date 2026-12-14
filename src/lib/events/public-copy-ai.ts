import type { OpenAiConfig } from "@/lib/env";
import { getOpenAiConfig } from "@/lib/env";
import { buildFacebookCopy, type FacebookCopyInput } from "@/lib/events/facebook-copy";

const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const DEFAULT_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_TOKENS = 700;

export type PublicCopyFacts = {
  title?: string;
  description?: string;
  when?: string;
  where?: string;
  hosts?: string;
  price?: string;
  tickets?: string;
  links?: string;
  category?: string;
};

export type PublicCopyDraft = {
  title: string;
  description: string;
};

export type PublicCopyResult =
  | { ok: true; title: string; description: string }
  | { ok: false; configured: boolean; message: string };

export type GeneratePublicCopyDeps = {
  config?: OpenAiConfig | null;
  fetchImpl?: typeof fetch;
};

const PUBLIC_COPY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description"],
  properties: {
    title: { type: "string" },
    description: { type: "string" },
  },
} as const;

function fieldValue(fields: Array<{ key: string; value: string }>, key: string): string {
  return fields.find((field) => field.key === key)?.value.trim() ?? "";
}

/** Public paste fields only. Unknown input, including internal notes, is ignored. */
export function buildPublicCopyFacts(input: FacebookCopyInput): PublicCopyFacts {
  const pack = buildFacebookCopy(input);
  const facts: PublicCopyFacts = {
    title: fieldValue(pack.postFields, "title"),
    description: fieldValue(pack.postFields, "description"),
    when: fieldValue(pack.postFields, "when"),
    where: fieldValue(pack.postFields, "where"),
    hosts: fieldValue(pack.postFields, "hosts"),
    price: fieldValue(pack.postFields, "price"),
    tickets: fieldValue(pack.postFields, "tickets"),
    links: fieldValue(pack.postFields, "links"),
    category: fieldValue(pack.eventFields, "category"),
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value)) as PublicCopyFacts;
}

export function collectFactUrls(facts: PublicCopyFacts): string[] {
  const blob = Object.values(facts).join("\n");
  return blob.match(/https?:\/\/[^\s<>"']+/gi)?.map((url) => url.replace(/[),.;!?]+$/g, "")) ?? [];
}

export function stripUnknownUrls(text: string, allowed: string[]): string {
  const allowedKeys = new Set(allowed.map((url) => url.replace(/\/+$/, "")));
  return text
    .replace(/https?:\/\/[^\s<>"']+/gi, (match) => {
      const trailing = match.match(/[),.;!?]+$/)?.[0] ?? "";
      const url = match.slice(0, match.length - trailing.length);
      const key = url.replace(/\/+$/, "");
      return allowedKeys.has(key) ? match : "";
    })
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parsePublicCopy(payload: unknown, facts: PublicCopyFacts): PublicCopyDraft | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.title !== "string" || typeof record.description !== "string") return null;
  const allowed = collectFactUrls(facts);
  const title = stripUnknownUrls(record.title, allowed).slice(0, 140).trim();
  const description = stripUnknownUrls(record.description, allowed).slice(0, 2000).trim();
  if (!title || !description) return null;
  return { title, description };
}

function buildInstructions(): string {
  return [
    "You write the public title and description for a FloBama Music Hall Facebook post.",
    "Use only the facts in the JSON input. Do not invent performers, dates, times, prices, cities, venues, ticket links, genres, or claims that are not in those facts.",
    "If a fact is missing, leave it out. Do not guess.",
    "Title: one short public event name. You may polish wording, but keep the same show and the same people named in the facts.",
    "Description: two to four sentences of ready-to-paste prose. Do not add a labeled When/Where/Price block; staff paste those lines separately. You may mention a date, place, price, or link only by copying it from the facts.",
    "Do not mention internal notes, staff, or that you are an AI.",
  ].join(" ");
}

function extractResponseText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.output_text === "string" && record.output_text.trim()) return record.output_text.trim();
  if (Array.isArray(record.output)) {
    const chunks: string[] = [];
    for (const item of record.output) {
      if (!item || typeof item !== "object") continue;
      const content = (item as Record<string, unknown>).content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        if (!part || typeof part !== "object") continue;
        const text = (part as Record<string, unknown>).text;
        if (typeof text === "string" && text.trim()) chunks.push(text.trim());
      }
    }
    if (chunks.length) return chunks.join("\n");
  }
  return null;
}

function resolveConfig(deps?: GeneratePublicCopyDeps): OpenAiConfig | null {
  if (deps && "config" in deps) return deps.config ?? null;
  return getOpenAiConfig();
}

export async function generatePublicCopy(
  input: FacebookCopyInput,
  deps?: GeneratePublicCopyDeps,
): Promise<PublicCopyResult> {
  const facts = buildPublicCopyFacts(input);
  if (Object.keys(facts).length === 0) {
    return { ok: false, configured: true, message: "Add public event details before writing copy." };
  }

  const config = resolveConfig(deps);
  if (!config) {
    return {
      ok: false,
      configured: false,
      message: "AI copy is off until OPENAI_API_KEY is set on the server. Showing the template text.",
    };
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(OPENAI_RESPONSES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        instructions: buildInstructions(),
        input: JSON.stringify(facts),
        max_output_tokens: MAX_OUTPUT_TOKENS,
        text: {
          format: {
            type: "json_schema",
            name: "public_event_copy",
            strict: true,
            schema: PUBLIC_COPY_SCHEMA,
          },
        },
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = { message: text.slice(0, 240) };
      }
    }
    if (!response.ok) {
      const message =
        body && typeof body === "object" && typeof (body as { error?: { message?: string } }).error?.message === "string"
          ? (body as { error: { message: string } }).error.message
          : `OpenAI request failed (${response.status}).`;
      return { ok: false, configured: true, message: `AI copy failed (${message}). Showing the template text.` };
    }

    const outputText = extractResponseText(body);
    if (!outputText) {
      return { ok: false, configured: true, message: "AI copy came back empty. Showing the template text." };
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(outputText) as unknown;
    } catch {
      return { ok: false, configured: true, message: "AI copy was not usable. Showing the template text." };
    }
    const draft = parsePublicCopy(parsedJson, facts);
    if (!draft) {
      return { ok: false, configured: true, message: "AI copy left out a title or description. Showing the template text." };
    }
    return { ok: true, title: draft.title, description: draft.description };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, configured: true, message: "AI copy took too long. Showing the template text." };
    }
    return { ok: false, configured: true, message: "AI copy could not be reached. Showing the template text." };
  } finally {
    clearTimeout(timer);
  }
}
