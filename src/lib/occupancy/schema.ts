import { z } from "zod";

export const OCCUPANCY_MIGRATION = "20261217000079_occupancy.sql";
export const RUN_TTL_MS = 90_000;
export const MAX_SCAN_ZONES = 6;
export const OPERATOR_SCAN_MODE = "operator-pause" as const;
export const REQUEST_TTL_MS = 20_000;
export const ECAMM_FRESH_MS = 8_000;
const screenMaskSchema = z.object({
  left: z.number().min(0).max(1), top: z.number().min(0).max(1),
  right: z.number().min(0).max(1), bottom: z.number().min(0).max(1),
}).refine(m=>m.left<m.right&&m.top<m.bottom, "Screen masks must have positive width and height.");
export const zoneSchema = z.object({
  label: z.string().trim().min(1).max(40),
  preset: z.number().int().min(0).max(99),
  left: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
  screenMasks: z.array(screenMaskSchema).max(8).optional(),
}).refine((zone) => zone.left < zone.right, "The left boundary must precede the right boundary.");
export const presetsSchema = z.array(zoneSchema).min(1).max(MAX_SCAN_ZONES)
  .refine((zones) => new Set(zones.map((zone) => zone.preset)).size === zones.length, "Use distinct presets.")
  .refine((zones) => new Set(zones.map((zone) => zone.label.toLowerCase())).size === zones.length, "Use distinct zone names.");
export const settingsSchema = z.object({
  enabled: z.boolean(),
  automatic: z.boolean(),
  intervalMinutes: z.number().int().min(1).max(60),
  sourceKey: z.string().trim().min(1).max(160),
  zones: presetsSchema,
  returnPreset: z.number().int().min(0).max(99),
  calibrated: z.boolean(),
  expectedRevision: z.string().datetime({offset:true}).optional(),
});
export const countSchema = z.object({ label: z.string().min(1).max(40), count: z.number().int().min(0).max(600) });
export type Zone = z.infer<typeof zoneSchema>;
export type Count = z.infer<typeof countSchema>;

export function ecammIsIdle(row: {
  last_success_at: string | null;
  reported_at: string;
  last_error: string | null;
  endpoint_status: unknown;
  button_label: string | null;
  pause_button_label: string | null;
}, now = Date.now()) {
  const fresh = (value: string | null) => value !== null && now - Date.parse(value) >= -1000 && now - Date.parse(value) <= ECAMM_FRESH_MS;
  const payload = row.endpoint_status as { live?: { connected?: boolean; broadcast?: { active?: boolean; kind?: string }; permission?: string } } | null;
  const live = payload?.live;
  // Do not use a loose "contains record" inference: paused/stop/unknown all block.
  const label = row.button_label?.trim().toLowerCase() ?? "";
  const idleLabels = /^(start (recording|record|streaming|stream|broadcast|broadcasting|live streaming)|go live|record)$/;
  return fresh(row.reported_at) && fresh(row.last_success_at) && !row.last_error &&
    live?.connected === true && live.broadcast?.active === false && live.broadcast.kind === "idle" &&
    idleLabels.test(label) && !/resume/i.test(row.pause_button_label ?? "");
}

// Only positive, fresh evidence of production activity blocks a passive preview.
// It is deliberately NOT a permission to move PTZ; ecammIsIdle is stricter.
export function ecammIsActive(row: {
  reported_at: string; last_success_at: string|null; endpoint_status: unknown;
  button_label: string|null; pause_button_label: string|null;
}, now=Date.now()) {
  const fresh=(value:string|null)=>value!==null&&now-Date.parse(value)>=-1000&&now-Date.parse(value)<=ECAMM_FRESH_MS;
  if(!fresh(row.reported_at)||!fresh(row.last_success_at))return false;
  const live=(row.endpoint_status as {live?:{connected?:boolean;broadcast?:{active?:boolean}}}|null)?.live;
  return live?.connected===true&&(live.broadcast?.active===true||
    /\b(?:stop|end|pause|resume) (?:record(?:ing)?|stream(?:ing)?|broadcast(?:ing)?|live)\b/i.test(row.button_label??"")||
    /\bresume\b/i.test(row.pause_button_label??""));
}

export const taughtZonesSchema = z.array(z.object({
  preset: z.number().int().min(0).max(99),
  label: z.string().trim().min(1).max(40),
})).min(1).max(MAX_SCAN_ZONES)
  .refine(zones=>new Set(zones.map(z=>z.preset)).size===zones.length, "Use distinct camera slots.");

export function parseTaughtZones(input: unknown): Array<{preset:number;label:string}> {
  if(typeof input!=="string"||input.length>2000)return [];
  try {
    const result=taughtZonesSchema.safeParse(JSON.parse(input));
    return result.success?result.data:[];
  } catch { return []; }
}

export function addTaughtZones(existing: Zone[], captured: Array<{preset:number;label:string}>): Zone[] {
  const next=[...existing];
  for(const zone of captured){
    if(next.some(z=>z.preset===zone.preset))continue;
    const seed=zone.label;
    let label=seed;
    for(let n=2;next.some(z=>z.label.toLowerCase()===label.toLowerCase());n++){
      const suffix=` (${n})`;
      label=seed.slice(0,40-suffix.length)+suffix;
    }
    next.push({preset:zone.preset,label,left:0,right:1});
  }
  return next;
}
