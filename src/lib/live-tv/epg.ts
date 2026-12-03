import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";

export type EpgProgramme = {
  title: string;
  start: string;
  stop: string;
};

export type EpgNowNext = {
  tvgId: string;
  nowTitle: string | null;
  nowStart: string | null;
  nowStop: string | null;
  nextTitle: string | null;
  nextStart: string | null;
  nextStop: string | null;
};

type Programme = {
  title: string;
  start: Date;
  stop: Date;
};

type Slot = {
  now: Programme | null;
  next: Programme | null;
};

export function parseXmltvTime(value: string): Date | null {
  const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*(Z|[+-]\d{2}:?\d{2})?$/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, zone] = match;
  let offset = "Z";
  if (zone && zone !== "Z") {
    offset = zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  }
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const point = Number(code);
      return Number.isFinite(point) ? String.fromCodePoint(point) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function attribute(source: string, name: string): string {
  const match = source.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return (match?.[1] ?? match?.[2] ?? "").trim();
}

function consider(slots: Map<string, Slot>, channel: string, programme: Programme, nowMs: number) {
  if (!channel || programme.stop.getTime() <= nowMs) return;
  const slot = slots.get(channel) ?? { now: null, next: null };
  if (programme.start.getTime() <= nowMs) {
    if (!slot.now || programme.start > slot.now.start) slot.now = programme;
  } else if (!slot.next || programme.start < slot.next.start) {
    slot.next = programme;
  }
  slots.set(channel, slot);
}

function titleFrom(fragment: string): string {
  const lower = fragment.toLowerCase();
  const titleOpen = lower.indexOf("<title");
  if (titleOpen < 0) return "";
  const titleStart = fragment.indexOf(">", titleOpen);
  const titleEnd = lower.indexOf("</title>", titleStart + 1);
  if (titleStart < 0 || titleEnd < 0) return "";
  return decodeXml(fragment.slice(titleStart + 1, titleEnd)).slice(0, 300);
}

/** Sliding-window XMLTV scan. Only the current and next programme per channel are kept. */
export class XmltvScanner {
  private buffer = "";
  private skipping = false;
  private readonly slots = new Map<string, Slot>();

  constructor(private readonly now: Date) {}

  push(chunk: string) {
    this.buffer += chunk;
    this.drain(false);
  }

  finish(): EpgNowNext[] {
    this.drain(true);
    const rows: EpgNowNext[] = [];
    for (const [tvgId, slot] of this.slots) {
      if (!slot.now && !slot.next) continue;
      rows.push({
        tvgId,
        nowTitle: slot.now?.title ?? null,
        nowStart: slot.now?.start.toISOString() ?? null,
        nowStop: slot.now?.stop.toISOString() ?? null,
        nextTitle: slot.next?.title ?? null,
        nextStart: slot.next?.start.toISOString() ?? null,
        nextStop: slot.next?.stop.toISOString() ?? null,
      });
    }
    return rows;
  }

  private drain(end: boolean) {
    const nowMs = this.now.getTime();
    while (this.buffer.length > 0) {
      const lower = this.buffer.toLowerCase();
      if (this.skipping) {
        const close = lower.indexOf("</programme>");
        if (close < 0) {
          this.buffer = this.buffer.slice(Math.max(0, this.buffer.length - 16));
          return;
        }
        this.buffer = this.buffer.slice(close + "</programme>".length);
        this.skipping = false;
        continue;
      }
      const open = lower.indexOf("<programme");
      if (open < 0) {
        this.buffer = this.buffer.slice(Math.max(0, this.buffer.length - 16));
        return;
      }
      if (open > 0) this.buffer = this.buffer.slice(open);
      const headerEnd = this.buffer.indexOf(">");
      if (headerEnd < 0) {
        if (end || this.buffer.length > 100_000) this.buffer = "";
        return;
      }
      const header = this.buffer.slice(0, headerEnd);
      const channel = attribute(header, "channel").slice(0, 200);
      const start = parseXmltvTime(attribute(header, "start"));
      const stop = parseXmltvTime(attribute(header, "stop"));
      const close = this.buffer.toLowerCase().indexOf("</programme>", headerEnd);
      const titleWindow = this.buffer.slice(headerEnd, close >= 0 ? close : Math.min(this.buffer.length, headerEnd + 24_000));
      const title = titleFrom(titleWindow);
      if (channel && start && stop && title && stop > start) {
        consider(this.slots, channel, { title, start, stop }, nowMs);
      }
      if (close >= 0) {
        this.buffer = this.buffer.slice(close + "</programme>".length);
        continue;
      }
      if (!end && this.buffer.length < 24_000) return;
      this.buffer = this.buffer.slice(headerEnd + 1);
      this.skipping = true;
    }
  }
}

export function scanXmltv(xml: string, now: Date): EpgNowNext[] {
  const scanner = new XmltvScanner(now);
  const width = 32_768;
  for (let index = 0; index < xml.length; index += width) scanner.push(xml.slice(index, index + width));
  return scanner.finish();
}

async function textFromStream(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > 80 * 1024 * 1024) {
      stream.destroy();
      throw new Error("The guide is larger than the size limit.");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function parseXmltvBuffer(buffer: Buffer, now: Date): Promise<EpgNowNext[]> {
  const gzip = buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
  if (!gzip) return scanXmltv(buffer.toString("utf8"), now);
  const stream = Readable.from([buffer]).pipe(createGunzip());
  try {
    return scanXmltv(await textFromStream(stream), now);
  } catch {
    return [];
  }
}

export async function parseXmltvStream(stream: Readable, now: Date, gzip: boolean): Promise<EpgNowNext[]> {
  try {
    const source = gzip ? stream.pipe(createGunzip()) : stream;
    const scanner = new XmltvScanner(now);
    const decoder = new TextDecoder();
    let total = 0;
    for await (const chunk of source) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buffer.length;
      if (total > 80 * 1024 * 1024) {
        source.destroy();
        throw new Error("The guide is larger than the size limit.");
      }
      scanner.push(decoder.decode(buffer, { stream: true }));
    }
    scanner.push(decoder.decode());
    return scanner.finish();
  } catch (error) {
    if (error instanceof Error && /size limit/i.test(error.message)) throw error;
    return [];
  }
}
