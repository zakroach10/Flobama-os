import { createHash } from "node:crypto";
import { Readable } from "node:stream";

export type ParsedChannel = {
  name: string;
  groupTitle: string | null;
  tvgLogo: string | null;
  tvgId: string | null;
  streamUrl: string;
  sourceKey: string;
};

const ATTR_RE = /([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;

export function channelSourceKey(streamUrl: string): string {
  const url = new URL(streamUrl);
  url.hostname = url.hostname.toLowerCase();
  url.hash = "";
  return createHash("sha256").update(url.toString()).digest("hex").slice(0, 40);
}

function clip(value: string, max: number): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed.length > max ? trimmed.slice(0, max).trim() : trimmed;
}

function cleanOptional(value: string | undefined, max: number): string | null {
  if (!value) return null;
  const trimmed = clip(value, max);
  return trimmed || null;
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(ATTR_RE)) {
    const key = (match[1] ?? "").toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (key) attrs[key] = value.trim();
  }
  return attrs;
}

function splitExtinf(body: string): { meta: string; title: string } {
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ",") return { meta: body.slice(0, index), title: body.slice(index + 1) };
  }
  return { meta: body, title: "" };
}

export function parseExtinf(line: string, fallbackGroup: string | null): Omit<ParsedChannel, "streamUrl" | "sourceKey"> | null {
  if (!line.toUpperCase().startsWith("#EXTINF:")) return null;
  const { meta, title } = splitExtinf(line.slice("#EXTINF:".length));
  const attrs = parseAttributes(meta);
  const name = clip(title || attrs["tvg-name"] || "Channel", 200) || "Channel";
  const logo = cleanOptional(attrs["tvg-logo"], 2000);
  return {
    name,
    groupTitle: cleanOptional(attrs["group-title"], 120) ?? fallbackGroup,
    tvgLogo: logo && /^https?:\/\//i.test(logo) ? logo : null,
    tvgId: cleanOptional(attrs["tvg-id"], 200),
  };
}

export function resolveStreamUrl(raw: string, baseUrl: string | null): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  try {
    const url = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.toString().length > 4000) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export async function* iterateTextLines(text: string): AsyncGenerator<string> {
  const normalized = text.replace(/^\uFEFF/, "");
  let start = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    if (normalized[index] !== "\n") continue;
    let line = normalized.slice(start, index);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    start = index + 1;
    yield line;
  }
  let last = normalized.slice(start);
  if (last.endsWith("\r")) last = last.slice(0, -1);
  if (last) yield last;
}

export async function* iterateByteLines(stream: Readable): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let first = true;
  for await (const chunk of stream) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array);
    buffer += decoder.decode(bytes, { stream: true });
    if (first) {
      buffer = buffer.replace(/^\uFEFF/, "");
      first = false;
    }
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      let line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.length <= 8000) yield line;
      newline = buffer.indexOf("\n");
    }
    if (buffer.length > 8000) buffer = "";
  }
  buffer += decoder.decode();
  if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1);
  if (buffer && buffer.length <= 8000) yield buffer;
}

export async function* generateM3uChannels(
  lines: AsyncIterable<string>,
  baseUrl: string | null,
): AsyncGenerator<ParsedChannel> {
  const seen = new Set<string>();
  let pending: Omit<ParsedChannel, "streamUrl" | "sourceKey"> | null = null;
  let fallbackGroup: string | null = null;

  for await (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.toUpperCase().startsWith("#EXTGRP:")) {
      fallbackGroup = clip(line.slice("#EXTGRP:".length), 120) || null;
      continue;
    }
    if (line.toUpperCase().startsWith("#EXTINF:")) {
      pending = parseExtinf(line, fallbackGroup);
      continue;
    }
    if (line.startsWith("#")) continue;
    if (!pending) continue;
    const info = pending;
    pending = null;
    const streamUrl = resolveStreamUrl(line, baseUrl);
    if (!streamUrl) continue;
    let sourceKey: string;
    try {
      sourceKey = channelSourceKey(streamUrl);
    } catch {
      continue;
    }
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);
    yield { ...info, streamUrl, sourceKey };
  }
}

export async function parseM3uLines(lines: AsyncIterable<string>, baseUrl: string | null): Promise<ParsedChannel[]> {
  const channels: ParsedChannel[] = [];
  for await (const channel of generateM3uChannels(lines, baseUrl)) channels.push(channel);
  return channels;
}

export async function parseM3u(text: string, baseUrl: string | null): Promise<ParsedChannel[]> {
  return parseM3uLines(iterateTextLines(text), baseUrl);
}

export function chunkItems<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  const width = Math.max(1, size);
  for (let index = 0; index < items.length; index += width) {
    chunks.push(items.slice(index, index + width));
  }
  return chunks;
}
