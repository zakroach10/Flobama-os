import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { readBearerToken } from "@/lib/cameras/agent-auth";
import { ecammIsActive, ecammIsIdle, presetsSchema, countSchema, REQUEST_TTL_MS, RUN_TTL_MS, MAX_SCAN_ZONES, OPERATOR_SCAN_MODE, zoneSchema } from "@/lib/occupancy/schema";
import { verifyDesktopGrant } from "@/lib/auth/desktop-session";
import { FLO_BAMA_VENUE_ID } from "@/lib/constants";
import type { Database } from "@/lib/database.types";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Admin = SupabaseClient<Database>;
type Settings = Database["public"]["Tables"]["occupancy_settings"]["Row"];
const sourceSchema=z.string().min(1).max(160);
const revisionSchema=z.string().datetime({offset:true});
const desktopProof=z.object({grant:z.string().max(3000),challenge:z.string().regex(/^[a-f0-9]{64}$/)});
const statusSchema = z.object({ singleZone:z.literal(true).optional(), localReady: z.boolean(), localReason: z.string().max(180).optional(), ecammUuid: z.string().min(1).max(100).optional(), scanMode: z.literal(OPERATOR_SCAN_MODE).optional() });
const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("calibrate"), sourceKey:sourceSchema.optional(), proof:desktopProof.optional() }),
  z.object({ operation: z.literal("setupRead"),proof:desktopProof }),
  z.object({ operation: z.literal("setupPause"),proof:desktopProof,revision:revisionSchema }),
  z.object({ operation: z.literal("setupSave"),proof:desktopProof,revision:revisionSchema,sourceKey:sourceSchema,zones:presetsSchema,
    returnPreset:z.number().int().min(0).max(99),automatic:z.boolean(),interval:z.number().int().min(1).max(60),verified:z.literal(true) }),
  z.object({ operation: z.literal("setupEnable"),proof:desktopProof,revision:revisionSchema }),
  statusSchema.extend({ operation: z.literal("poll"), manual: z.boolean().optional() }),
  z.object({ operation: z.literal("monitor"), passive:z.boolean().optional(), sourceKey: z.string().min(1).max(256).optional(), ecammUuid: z.string().min(1).max(100).optional(), scanMode: z.literal(OPERATOR_SCAN_MODE).optional(), runId: z.string().uuid().optional(), revision: z.string().optional() }),
  statusSchema.extend({ operation: z.literal("guard"), runId: z.string().uuid(), revision: z.string() }),
  z.object({ operation: z.literal("finish"), runId: z.string().uuid(), revision: z.string(), counts: z.array(countSchema).min(1).max(MAX_SCAN_ZONES).optional(), error: z.string().max(180).optional() }),
]);
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const age = (v: string | null) => v ? Date.now() - Date.parse(v) : Infinity;

async function cameraForControl(admin: Admin, s: Settings) {
  if (!s.camera_source_key) return { reason: "Choose the physical scan camera in Live Occupancy settings." };
  const now = new Date().toISOString();
  const [camera, leases, commands, hidden] = await Promise.all([
    admin.from("camera_sources").select("title,connection_target,protocol,is_program_output,is_simulated")
      .eq("venue_id", s.venue_id).eq("source_key", s.camera_source_key).maybeSingle(),
    admin.from("camera_control_leases").select("camera_id").eq("venue_id", s.venue_id).gt("expires_at", now).limit(1),
    admin.from("camera_commands").select("id").eq("venue_id", s.venue_id)
      .or(`and(status.in.(pending,accepted),expires_at.gt.${now}),issued_at.gt.${new Date(Date.now()-4000).toISOString()}`).limit(1),
    admin.from("camera_hidden_sources").select("source_key").eq("venue_id", s.venue_id).eq("source_key", s.camera_source_key).maybeSingle(),
  ]);
  if ([camera, leases, commands, hidden].some((r) => r.error)) return { reason: "Safety telemetry unavailable." };
  if (leases.data?.length || commands.data?.length) return { reason: "Paused: PTZ control is in use." };
  const c = camera.data;
  if (!c?.connection_target || c.protocol !== "ndi_ptz" || c.is_program_output || c.is_simulated || hidden.data) return { reason: "Selected physical NDI camera is unavailable." };
  return { source: c.connection_target, sourceKey: s.camera_source_key };
}

async function safety(admin: Admin, s: Settings, localReady: boolean, localReason?: string, ecammUuid?: string, operatorPause=false, singleZone=false) {
  if (!s.enabled) return { reason: "Disabled in Settings." };
  if (!localReady) return { reason: localReason || "Local client interlock is not armed." };
  const zones = presetsSchema.safeParse(s.presets);
  if (!s.calibrated || !zones.success || !s.camera_source_key || s.return_preset == null) {
    return { reason: "Camera and count zones need calibration." };
  }
  if(zones.data.length===1&&!(operatorPause&&singleZone))return {reason:"Update FloBama OS to run a single-view sweep."};
  if (!operatorPause && zones.data.length > 3) return { reason: "Update FloBama OS to scan more than three zones." };
  if (!operatorPause && zones.data.some(zone=>zone.screenMasks?.length)) return { reason: "Update FloBama OS to use screen exclusion zones." };
  const camera = await cameraForControl(admin,s);
  if ("reason" in camera) return camera;
  if (!operatorPause) {
    // Older desktops still require their original Ecamm interlock.
    const ecamm = await admin.from("production_device_status").select("device_id,ecamm_client_uuid,last_success_at,reported_at,last_error,endpoint_status,button_label,pause_button_label")
      .eq("venue_id", s.venue_id);
    if (ecamm.error) return { reason: "Safety telemetry unavailable." };
    const selected = ecamm.data?.find((row) => row.device_id === s.ecamm_device_id);
    if (!selected || !ecammUuid || selected.ecamm_client_uuid !== ecammUuid || !ecammIsIdle(selected) || ecamm.data?.some((row) => row.device_id !== selected.device_id && age(row.reported_at) <= 8000 && !ecammIsIdle(row))) {
      return { reason: "Paused: Ecamm is recording, streaming, or idle status is unverified." };
    }
  }
  return { ...camera, zones: zones.data, returnPreset: s.return_preset };
}

// A passive preview is separate from permission to move a camera. It is scoped
// to registered physical NDI cameras. Known active recording pauses passive AI;
// only a guarded scan requires positively verified idle status.
async function monitor(admin: Admin, s: Settings, sourceKey?: string, ecammUuid?: string, passive=false, operatorRun=false) {
  const [sources, hidden, ecamm] = await Promise.all([
    admin.from("camera_sources").select("source_key,title,connection_target")
      .eq("venue_id",s.venue_id).eq("protocol","ndi_ptz").eq("is_simulated",false).eq("is_program_output",false).order("title"),
    admin.from("camera_hidden_sources").select("source_key").eq("venue_id",s.venue_id),
    operatorRun ? Promise.resolve({data:null,error:null}) : admin.from("production_device_status").select("device_id,ecamm_client_uuid,last_success_at,reported_at,last_error,endpoint_status,button_label,pause_button_label").eq("venue_id",s.venue_id),
  ]);
  if(sources.error||hidden.error||ecamm.error) return {allowed:false,cameras:[],reason:"Preview telemetry unavailable."};
  const hiddenKeys=new Set((hidden.data??[]).map(row=>row.source_key));
  const eligible=(sources.data??[]).filter(row=>row.connection_target&&!hiddenKeys.has(row.source_key));
  // Ambiguous source names or keys are excluded, rather than choosing arbitrarily.
  const physical=eligible.filter(row=>eligible.filter(other=>other.source_key===row.source_key).length===1&&eligible.filter(other=>other.connection_target===row.connection_target).length===1);
  const cameras=physical.map(row=>({key:row.source_key,title:row.title}));
  const selected=physical.find(row=>row.source_key===(sourceKey??s.camera_source_key))??(!sourceKey?physical[0]:undefined);
  const common={cameras,sourceKey:selected?.source_key??null};
  if(!selected) return {...common,allowed:false,reason:"Choose an available physical NDI camera."};
  // During an active scan, the passive monitor can only show the configured scan camera.
  if(s.active_run&&selected.source_key!==s.camera_source_key) return {...common,allowed:false,reason:"Preview is restricted to the scan camera during an active scan."};
  if(operatorRun) return {...common,allowed:true,source:selected.connection_target,reason:null};
  if(passive){
    // A read-only receiver remains useful when the runner is not on this Mac.
    // A confirmed fresh active status still pauses AI; unknown states never
    // authorize PTZ movement (the independent safety/guard code is unchanged).
    const active=(ecamm.data??[]).some(row=>ecammIsActive(row));
    if(active)return {...common,allowed:false,reason:"Live AI paused: Ecamm is recording or streaming."};
    return {...common,allowed:true,source:selected.connection_target,reason:null};
  }
  const matching=(ecamm.data??[]).filter(row=>row.ecamm_client_uuid===ecammUuid&&(!s.ecamm_device_id||row.device_id===s.ecamm_device_id));
  if(!ecammUuid||matching.length!==1||!ecammIsIdle(matching[0])||
    (ecamm.data??[]).some(row=>row.device_id!==matching[0].device_id&&age(row.reported_at)<=8000&&!ecammIsIdle(row))) {
    return {...common,allowed:false,reason:"Live AI paused: Ecamm is recording, streaming, or idle status is unverified."};
  }
  return {...common,allowed:true,source:selected.connection_target,reason:null};
}

export async function POST(request: Request) {
  const token = readBearerToken(request);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return json({ error: "Occupancy client token required." }, 401);
  const admin = createServiceRoleClient();
  if (!admin) return json({ error: "Service unavailable." }, 503);
  const credential = await admin.from("occupancy_client_credentials").select("venue_id").eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (credential.error) return json({ error: "Occupancy migration or database unavailable." }, 503);
  if (!credential.data) return json({ error: "Invalid occupancy client credential." }, 401);
  const venueId = credential.data.venue_id;
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid occupancy client payload." }, 400);
  const input = parsed.data;
  const settings = await admin.from("occupancy_settings").select("*").eq("venue_id", venueId).maybeSingle();
  if (settings.error || !settings.data) return json({ error: "Occupancy settings unavailable." }, 503);
  const s = settings.data;
  const now = new Date().toISOString();

  if (input.operation === "setupRead" || input.operation === "setupPause" || input.operation === "setupSave" ||
      input.operation === "setupEnable" || (input.operation === "calibrate" && input.sourceKey !== undefined)) {
    const actor=verifyDesktopGrant(input.proof?.grant,input.proof?.challenge)?.actor;
    if(venueId!==FLO_BAMA_VENUE_ID||!actor?.configureOccupancy||!actor.occupancy){
      return json({ok:false,message:"Administrator camera access is required. Sign in again on the Mac."});
    }
  }
  if(input.operation==="setupRead"){
    const available=await monitor(admin,s,undefined,undefined,false,true);
    const zones=presetsSchema.safeParse(s.presets);
    return json({ok:true,setup:{revision:s.updated_at,enabled:s.enabled,active:!!s.active_run,automatic:s.automatic,
      interval:s.interval_minutes,sourceKey:s.camera_source_key,returnPreset:s.return_preset,calibrated:s.calibrated,
      zones:zones.success?zones.data:[],cameras:available.cameras}});
  }
  if(input.operation==="setupPause"||input.operation==="setupSave"||input.operation==="setupEnable"){
    if(input.revision!==s.updated_at)return json({ok:false,message:"Scan settings changed. Reload Camera Setup and try again."});
    if(input.operation==="setupPause"){
      const changed=await admin.from("occupancy_settings").update({enabled:false,request_at:null,updated_at:now})
        .eq("venue_id",venueId).eq("updated_at",s.updated_at).select("venue_id").maybeSingle();
      if(changed.error||!changed.data)return json({ok:false,message:"Could not pause scans. Reload and try again."});
      return json({ok:true,message:"Venue scanning paused. A camera move already sent can finish."});
    }
    if(s.enabled||s.active_run)return json({ok:false,message:"Pause venue scans and wait for any active sweep to finish."});
    const configured=presetsSchema.safeParse(s.presets);
    let patch:Database["public"]["Tables"]["occupancy_settings"]["Update"];
    if(input.operation==="setupSave"){
      const sameCamera=s.camera_source_key===input.sourceKey;
      if(!(sameCamera&&s.return_preset===input.returnPreset)&&!input.zones.some(z=>z.preset===input.returnPreset)){
        return json({ok:false,message:"Choose one of the saved views as the return view."});
      }
      const camera=await cameraForControl(admin,{...s,camera_source_key:input.sourceKey});
      if("reason" in camera)return json({ok:false,message:camera.reason});
      patch={camera_source_key:input.sourceKey,presets:input.zones,return_preset:input.returnPreset,calibrated:true,enabled:false,automatic:input.automatic,interval_minutes:input.interval,request_at:null,updated_at:now};
    }else{
      if(!s.calibrated||!configured.success||s.return_preset==null)return json({ok:false,message:"Save and verify the sweep first."});
      const camera=await cameraForControl(admin,s);
      if("reason" in camera)return json({ok:false,message:camera.reason});
      patch={enabled:true,request_at:null,updated_at:now};
    }
    const changed=await admin.from("occupancy_settings").update(patch).eq("venue_id",venueId).eq("updated_at",s.updated_at)
      .eq("enabled",false).is("active_run",null).select("venue_id").maybeSingle();
    if(changed.error||!changed.data)return json({ok:false,message:"Sweep settings changed or could not be saved. Reload and try again."});
    return json({ok:true,message:input.operation==="setupSave"?"Sweep saved. Scans are still paused.":"Venue scans enabled. Arm scanning on this Mac when safe."});
  }
  if (input.operation === "calibrate") {
    if (s.enabled || s.active_run && age(s.run_started_at) < RUN_TTL_MS) {
      return json({allowed:false,reason:"Disable all scans in Live Occupancy settings and wait for any active sweep to stop."});
    }
    const camera=await cameraForControl(admin,{...s,camera_source_key:input.sourceKey??s.camera_source_key});
    if ("reason" in camera) return json({allowed:false,reason:camera.reason});
    const sameCamera=camera.sourceKey===s.camera_source_key;
    const teachPlan = z.array(zoneSchema).max(MAX_SCAN_ZONES).safeParse(sameCamera?s.presets:[]);
    return json({allowed:true,...camera,
      revision:s.updated_at,
      configuredSlots:teachPlan.success?teachPlan.data.map(zone=>zone.preset):null,
      protectedSlots:teachPlan.success?[...teachPlan.data.map(zone=>zone.preset),...(!sameCamera||s.return_preset==null?[]:[s.return_preset])]:null,
    });
  }
  if (input.operation === "monitor") {
    const operatorRun = input.scanMode === OPERATOR_SCAN_MODE;
    if (operatorRun && (!input.runId || !s.enabled || s.active_run !== input.runId || s.updated_at !== input.revision ||
      age(s.run_started_at) >= RUN_TTL_MS || s.camera_source_key !== input.sourceKey)) {
      return json({allowed:false,cameras:[],reason:"Scan authorization expired."});
    }
    return json(await monitor(admin,s,input.sourceKey,input.ecammUuid,input.passive,operatorRun));
  }

  if (input.operation === "finish") {
    if (s.active_run !== input.runId) return json({ error: "Run no longer active." }, 409);
    let reason = input.error || "Scan interrupted.";
    let saved = false;
    const zones = presetsSchema.safeParse(s.presets);
    if (input.counts && !input.error && s.enabled && s.updated_at === input.revision && age(s.run_started_at) < RUN_TTL_MS &&
        zones.success && input.counts.length === zones.data.length && input.counts.every((count,i) => count.label === zones.data[i].label)) {
      const total = input.counts.reduce((sum,c) => sum+c.count,0);
      const result = await admin.from("occupancy_scans").upsert({ id: input.runId, venue_id: venueId, total, zones: input.counts }, { onConflict: "id", ignoreDuplicates: true });
      if (result.error) return json({ error: "Could not save scan." }, 503);
      reason = "Scan complete.";
      saved = true;
    }
    const finished = await admin.from("occupancy_settings").update({ active_run: null, run_started_at: null, client_status: reason, last_seen_at: now })
      .eq("venue_id",venueId).eq("active_run",input.runId);
    return finished.error ? json({ error: "Could not release scan." }, 503) : json({ saved });
  }
  const safe = await safety(admin, s, input.localReady, input.localReason, input.ecammUuid, input.scanMode === OPERATOR_SCAN_MODE, input.singleZone===true);
  const reason = "reason" in safe ? safe.reason : null;
  if (input.operation === "guard") {
    const permitted = !reason && s.active_run === input.runId && s.updated_at === input.revision && age(s.run_started_at) < RUN_TTL_MS;
    // Fail closed if telemetry or configuration changes, including master-disable.
    const updated = await admin.from("occupancy_settings").update({ last_seen_at: now, client_status: permitted ? "Scanning room zones…" : reason || "Scan authorization expired." }).eq("venue_id",venueId);
    return json({ allowed: permitted && !updated.error, reason: permitted && !updated.error ? null : reason || "Scan authorization expired." });
  }

  // Recover a crashed client; never resume its partially completed scan.
  if (s.active_run) {
    if (age(s.run_started_at) >= RUN_TTL_MS) {
      await admin.from("occupancy_settings").update({ active_run: null, run_started_at: null, client_status: "Previous scan timed out.", last_seen_at: now }).eq("venue_id",venueId).eq("active_run",s.active_run);
      return json({ run: null, reason: "Previous scan timed out." });
    }
    return json({ run: null, reason: "Scan already running." });
  }
  // The paired local desktop can request a one-time scan. The same safety
  // and master-enable gates apply; the token cannot bypass either.
  const requested = age(s.request_at) < REQUEST_TTL_MS || input.manual === true;
  const due = s.automatic && age(s.last_started_at) >= s.interval_minutes * 60_000;
  if (reason || !requested && !due) {
    const clearRequest = s.request_at && (reason || !requested);
    const updated = await admin.from("occupancy_settings").update({ last_seen_at: now, client_status: reason || "Ready for scan.", ...(clearRequest ? { request_at: null } : {}) })
      .eq("venue_id",venueId).eq("updated_at",s.updated_at).is("active_run",null);
    return updated.error ? json({ error: "Could not update status." },503) : json({ run: null, reason });
  }
  if ("reason" in safe) return json({ run: null });
  const runId = randomUUID();
  const claimed = await admin.from("occupancy_settings").update({ active_run: runId, run_started_at: now, last_started_at: now, request_at: null, last_seen_at: now, client_status: "Starting room sweep…" })
    .eq("venue_id",venueId).eq("updated_at",s.updated_at).is("active_run",null).select("active_run").maybeSingle();
  if (claimed.error) return json({ error: "Could not claim scan." },503);
  if (!claimed.data) return json({ run: null });
  return json({ run: { id: runId, revision: s.updated_at, ...(input.scanMode === OPERATOR_SCAN_MODE ? {scanMode: OPERATOR_SCAN_MODE} : {}), ...safe } });
}
