"use server";

import { z } from "zod";
import { getStaffContext } from "@/lib/auth/staff";
import { canConfigureCameraConnector } from "@/lib/auth/permissions";
import { createAnonSupabaseClient } from "@/lib/supabase/anon";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";
import { isRoomTakeoverOwner, ROOM_TAKEOVER_CAPABILITY, ROOM_TAKEOVER_MS } from "@/lib/cameras/room-view-takeover";
import { CAMERA_CONNECTOR_STALE_MS } from "@/lib/cameras/types";

const id = z.string().uuid();
const request = z.object({ sessionId:id, password:z.string().min(1).max(1024) });
const fail = (message = "Camera takeover is unavailable.") => ({ok:false as const,message});

async function authorizedOwner() {
  const user=await getStaffContext();
  if (user.status!=="ok" || !canConfigureCameraConnector(user.role) || !isRoomTakeoverOwner(user.userId) ||
      !roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW,process.env.VERCEL_ENV,user.venue.id)) return null;
  const db=createServiceRoleClient();
  return db ? {user,db} : null;
}

export async function beginRoomTakeoverAction(input: unknown) {
  const parsed=request.safeParse(input);
  if (!parsed.success) return fail("Enter your FloBama account password.");
  const gate=await authorizedOwner();
  const email=gate?.user.email;
  if (!gate || !email) return fail();
  const {user,db}=gate;
  const {data: limit,error: limitError}=await db.rpc("integration_consume_rate_limit",{
    p_bucket_key:`room-view-takeover:${user.userId}`,p_limit:5,p_window_seconds:300,
  });
  if (limitError || !limit || typeof limit!=="object" || Array.isArray(limit) || limit.allowed!==true)
    return fail("Too many confirmation attempts. Try again in five minutes.");

  // A separate in-memory auth client avoids replacing the current web or native session.
  const verifier=createAnonSupabaseClient();
  if (!verifier) return fail();
  try {
    const {data,error}=await verifier.auth.signInWithPassword({email,password:parsed.data.password});
    if (error || !data.session || data.user?.id!==user.userId) return fail("Could not verify your FloBama password.");
  } catch {
    return fail("Could not verify your FloBama password.");
  } finally {
    await verifier.auth.signOut({scope:"local"}).catch(()=>{});
  }

  const now=new Date();
  const {data:viewer}=await db.from("camera_preview_sessions").select("id,camera_id,device_id")
    .eq("id",parsed.data.sessionId).eq("venue_id",user.venue.id).eq("requester_user_id",user.userId)
    .eq("mode","webrtc").eq("status","active").gt("expires_at",now.toISOString()).maybeSingle();
  if (!viewer) return fail("Start Live View before taking camera control.");
  const {data:device}=await db.from("camera_connector_devices").select("id").eq("id",viewer.device_id)
    .eq("venue_id",user.venue.id).is("revoked_at",null).like("status_detail",ROOM_TAKEOVER_CAPABILITY+"%")
    .gt("last_seen_at",new Date(now.getTime()-CAMERA_CONNECTOR_STALE_MS).toISOString()).maybeSingle();
  if (!device) return fail("The booth Mac is offline or needs the takeover update.");
  const expiresAt=new Date(now.getTime()+ROOM_TAKEOVER_MS).toISOString();
  const {error}=await db.from("room_view_ptz_takeovers").upsert({
    session_id:viewer.id,confirmed_at:now.toISOString(),expires_at:expiresAt,
  },{onConflict:"session_id"});
  if (error) return fail();
  await db.from("camera_audit_log").insert({
    venue_id:user.venue.id,actor_user_id:user.userId,device_id:viewer.device_id,camera_id:viewer.camera_id,
    action:"room_ptz_takeover_started",detail:{expiresAt},
  });
  return {ok:true as const,expiresAt};
}

export async function endRoomTakeoverAction(input: unknown) {
  const parsed=id.safeParse(input);
  const gate=await authorizedOwner();
  if (!gate || !parsed.success) return fail();
  const {db,user}=gate;
  const {data:viewer}=await db.from("camera_preview_sessions").select("id,camera_id,device_id")
    .eq("id",parsed.data).eq("venue_id",user.venue.id).eq("requester_user_id",user.userId).eq("mode","webrtc").maybeSingle();
  if (!viewer) return fail();
  const {error}=await db.from("room_view_ptz_takeovers").delete().eq("session_id",viewer.id);
  if (error) return fail();
  await db.from("camera_audit_log").insert({
    venue_id:user.venue.id,actor_user_id:user.userId,device_id:viewer.device_id,camera_id:viewer.camera_id,
    action:"room_ptz_takeover_ended",detail:{},
  });
  return {ok:true as const};
}
