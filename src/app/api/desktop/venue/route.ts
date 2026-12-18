import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { desktopBearer, withDesktopAccessToken } from "@/lib/auth/desktop-request";
import { getStaffContext } from "@/lib/auth/staff";
import { desktopActor } from "@/lib/auth/desktop-session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { getPublicSupabaseEnv } from "@/lib/env";
import * as station from "@/actions/server-station";
import * as performances from "@/actions/server-station-performances";
import * as food from "@/actions/food-challenge";
import { activateLedWallSceneAction, createLedMediaSceneAction } from "@/actions/led-wall";
import { activateLedPlaylistAction, createLedPlaylistAction, addLedPlaylistItemAction, updateLedPlaylistItemAction, reorderLedPlaylistItemsAction, archiveLedPlaylistItemAction } from "@/actions/led-playlists";
import * as interactor from "@/actions/audience";
import * as trivia from "@/actions/trivia";
import { hasMenu, isWallOpsShell } from "@/lib/auth/menus";
import { loadAudienceWorkspace } from "@/lib/queries/audience";
import { listTriviaPacks, getStaffTriviaSession } from "@/lib/queries/trivia";
import { listTodayLedListings } from "@/lib/queries/artist-led";
import { activateDefaultAdRollAction, activateArtistLedAction, saveArtistLedMediaAction } from "@/actions/artist-led";
import { startLedWallTimerAction, controlLedWallTimerAction } from "@/actions/led-timer";
import { createDisplayPairingCodeAction } from "@/actions/display-devices";
import { enqueueEcammCallAction, refreshEcammAction } from "@/actions/production";
import { listLedWallScenes, getLedWallSettings } from "@/lib/queries/led-wall";
import { listStaffLedPlaylists, listStaffLedPlaylistItems, getPublicLedPlayback } from "@/lib/queries/led-playlists";
import { getServerStationWallStatus } from "@/lib/server-station/wall-status";
import { resolveLedSceneMediaUrl, resolveLedScenePreviewUrl } from "@/lib/server-station/scenes";
import { ledTimerFromRow } from "@/lib/screens/led-timer";
import { listCameraSources, listCameraDevices } from "@/lib/queries/cameras";
import { getVenueProductionDeviceStatus } from "@/lib/queries/production";
import { MAX_SCREEN_AD_BYTES } from "@/lib/screens/upload";
import { ledScenePosterStoragePath } from "@/lib/screens/led-poster";
import { authorizeLedWallMediaUpload, authorizeProgramming, authorizeAudienceRun, authorizeTriviaRun, authorizeLedWallActivate, canOperateCameras, canViewProduction, authorizeProductionControl } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (message: string) => ({ ok: false as const, message });
const uuid = z.string().uuid();
const envelope = z.object({ module: z.string().max(40), operation: z.string().max(40), input: z.record(z.string(), z.unknown()).default({}) });
const allowed = {
  wall: ["read","scene","playlist","resume","playlistItems","createPlaylist","addItem","updateItem","reorderItems","removeItem","pair","schedule","artist","interactorRead","interactorStart","interactorEnd","interactorTake","interactorClear","interactorVote","interactorReveal","triviaRead","triviaStart","triviaEnd","wallMediaPrepare","wallMediaSave"],
  stationWall: ["read","scene","playlist","resume"],
  server: ["read"],
  timer: ["read","start","control"],
  events: ["read"],
  active: ["read","remove","extend","cancel"],
  youtube: ["read","play","cancel"],
  performances: ["read","play","pause","resume","stop","seek","mute","volume"],
  upload: ["read","take","prepare","save"],
  message: ["prepare","publish"],
  specials: ["prepare","publish"],
  birthday: ["prepare","publish"],
  food: ["read","start","control","result"],
  cameras: ["read"],
  production: ["read","refresh","scene"],
  admin: ["read"],
} as const;
function isDesktopVenueOperation(module: string, operation: string) {
  return Object.hasOwn(allowed, module) && (allowed[module as keyof typeof allowed] as readonly string[]).includes(operation);
}
type RequestBody = z.infer<typeof envelope>;

async function execute(body: RequestBody) {
  const context = await getStaffContext();
  if (context.status !== "ok") return respond(fail("Sign in to FloBama OS."), context.status === "unauthenticated" ? 401 : context.status === "error" || context.status === "unconfigured" ? 503 : 403);
  const actor = await desktopActor(context);
  if (!actor || !actor.modules.includes(body.module as (typeof actor.modules)[number])) return respond(fail("Your account does not have access to this tool."), 403);
  const db = await createServerSupabaseClient();
  if (!db) return respond(fail("Database unavailable."), 503);
  const venue = context.venue.id;
  const { module, operation, input } = body;
  const canInteractor = hasMenu(context.menus, "audience") && authorizeAudienceRun(context.role).allowed;
  const canTrivia = !isWallOpsShell(context.menus) && authorizeTriviaRun(context.role).allowed;
  const canTake = authorizeLedWallActivate(context.role).allowed;
  const canUpload = authorizeLedWallMediaUpload(context.role, context.email, {
    userId:context.userId,wallOpsUserId:context.venue.wall_ops_user_id,
  }).allowed;
  let result: object = fail("Operation unavailable.");
  const readWall = async (approved: boolean) => {
    const [wall, playback, sceneRes, playlists, settings] = await Promise.all([
      getServerStationWallStatus(db, venue),
      getPublicLedPlayback(db, venue),
      approved ? station.listServerApprovedScenesAction() : listLedWallScenes(db, venue),
      listStaffLedPlaylists(db, venue),
      getLedWallSettings(db, venue),
    ]);
    if ("ok" in sceneRes && !sceneRes.ok) return fail(sceneRes.message);
    if ("error" in sceneRes && sceneRes.error) return fail(sceneRes.error);
    if (playback.error || playlists.error) return fail(playback.error || playlists.error || "Wall data unavailable.");
    const scenes = approved ? sceneRes.scenes : (sceneRes.scenes as Awaited<ReturnType<typeof listLedWallScenes>>["scenes"]).filter(s=>s.enabled).map(s=>({
      id:s.id,title:s.title,kind:s.kind,media_kind:s.media_kind,preview_url:resolveLedScenePreviewUrl(s),asset_url:s.kind==="media"?resolveLedSceneMediaUrl(s):null,obs_scene_name:s.obs_scene_name,artist_id:s.artist_id,
    }));
    return {ok:true,wall,playback:playback.playback,scenes,playlists:approved&&"playlists" in sceneRes?sceneRes.playlists:playlists.playlists,defaultPlaylistId:settings.settings?.default_playlist_id??null,canConfigure:actor.configureRunner,...(approved?{}:{canTake,canInteractor,canTrivia,canUpload,canAssignArtist:authorizeProgramming(context.role).allowed}),reportedAt:new Date().toISOString()};
  };
  switch (module) {
    case "wall":
    case "stationWall": {
      const approved = module === "stationWall";
      if (operation === "read") result = await readWall(approved);
      else if (operation === "schedule") {
        const schedule = await listTodayLedListings(db, venue, context.venue.timezone);
        result = schedule.error ? fail("The event lineup is not available.") :
          { ok:true, timeZone:context.venue.timezone, listings:schedule.listings.map(event=>({
            eventId:event.eventId,title:event.title, startsAt:event.startsAt,
            artists:event.artists.map(artist=>({
              artistId:artist.artistId, name:artist.name, defaultSceneId:artist.defaultSceneId,
              sceneIds:artist.scenes.map(scene=>scene.sceneId),
            })),
          })) };
      } else if (operation === "artist") {
        const ids = z.object({ eventId:uuid, artistId:uuid, sceneId:uuid }).safeParse(input);
        if(!canTake || !ids.success) return respond(fail("Choose an authorized scheduled visual."),403);
        const schedule = await listTodayLedListings(db, venue, context.venue.timezone);
        const artist = schedule.listings.find(row=>row.eventId===ids.data.eventId)?.artists.find(row=>row.artistId===ids.data.artistId);
        result = !schedule.error && artist?.scenes.some(scene=>scene.sceneId===ids.data.sceneId)
          ? await activateArtistLedAction(ids.data) : fail("That visual is no longer on today's schedule. Refresh the lineup.");
      } else if (operation.startsWith("interactor")) {
        if(!canInteractor) return respond(fail("Interactor access is not available."),403);
        switch(operation){
          case "interactorRead":{
            const workspace=await loadAudienceWorkspace(db,venue);
            result=workspace.error?fail("Interactor data is unavailable."):{ok:true,session:workspace.session,
              tools:workspace.tools.map(tool=>({id:tool.id,title:tool.title,kind:tool.kind,status:tool.status}))};break;
          }
          case "interactorStart": result=await interactor.startAudienceSessionAction(input);break;
          case "interactorEnd": result=await interactor.endAudienceSessionAction();break;
          case "interactorTake": result=await interactor.putAudienceToolOnWallAction(input);break;
          case "interactorClear": result=await interactor.clearAudienceWallAction();break;
          case "interactorVote": result=await interactor.setAudienceVotingAction(input);break;
          case "interactorReveal": result=await interactor.setAudienceRevealAction(input);break;
        }
      } else if (operation.startsWith("trivia")) {
        if(!canTrivia) return respond(fail("Trivia access is not available."),403);
        if(operation==="triviaRead"){
          const [packs,active]=await Promise.all([listTriviaPacks(db,venue),getStaffTriviaSession(db,venue)]);
          result=packs.error||active.error?fail("Trivia data is unavailable."):{ok:true,
            packs:packs.packs.filter(pack=>pack.enabled&&pack.questionCount>0).map(({id,title,questionCount})=>({id,title,questionCount})),
            session:active.session};
        }else if(operation==="triviaStart")result=await trivia.startTriviaAction(input);
        else result=await trivia.endTriviaAction();
      }
      else if (operation === "wallMediaPrepare" || operation === "wallMediaSave") {
        if (!canUpload) return respond(fail("Wall media upload access is not available."),403);
        const mime = z.enum(["image/png","video/mp4"]);
        const mediaInput = z.object({contentType:mime,sizeBytes:z.number().int().min(1).max(MAX_SCREEN_AD_BYTES),eventId:uuid.optional(),artistId:uuid.optional()}).safeParse(input);
        if(!mediaInput.success) return respond(fail("Choose a PNG or MP4 up to 50 MB."),400);
        const {contentType,sizeBytes,eventId,artistId}=mediaInput.data;
        if(artistId || eventId){
          if(!artistId||!eventId||!authorizeProgramming(context.role).allowed) return respond(fail("Artist programming access is required."),403);
          const schedule=await listTodayLedListings(db,venue,context.venue.timezone);
          if(schedule.error||!schedule.listings.some(event=>event.eventId===eventId&&event.artists.some(artist=>artist.artistId===artistId)))return respond(fail("Choose an artist on today's venue schedule."),400);
        }
        const bucket=db.storage.from("screen-ads");
        const owner=createHash("sha256").update(venue+":"+context.userId).digest("hex").slice(0,24);
        const ext=contentType==="image/png"?"png":"mp4";
        const prefix=venue+"/led/desktop-"+owner+"-";
        if(operation==="wallMediaPrepare"){
          const id=crypto.randomUUID();
          const storagePath=prefix+id+"."+ext;
          const [grant,poster]=await Promise.all([
            bucket.createSignedUploadUrl(storagePath),
            ext==="mp4"?bucket.createSignedUploadUrl(ledScenePosterStoragePath(storagePath)):null,
          ]);
          const env=getPublicSupabaseEnv();
          if(grant.error||!grant.data||!env)return respond(fail("Could not prepare an upload with your storage permissions."),409);
          result={ok:true,id,uploadUrl:grant.data.signedUrl,posterUploadUrl:poster?.data?.signedUrl??null,publicKey:env.anonKey};
        }else{
          const saved=z.object({id:uuid,title:z.string().trim().min(1).max(160)}).safeParse(input);
          if(!saved.success)return respond(fail("Enter a name to save the uploaded visual."),400);
          const storagePath=prefix+saved.data.id+"."+ext;
          const info=await bucket.info(storagePath);
          if(info.error||info.data?.size!==sizeBytes||info.data.contentType?.split(";")[0]!==contentType)return respond(fail("The expected file could not be verified. Nothing was added to the library."),409);
          // A repeated save must not create another library item for the same file.
          const {data:existing,error:lookupError}=await db.from("led_wall_scenes")
            .select("id,artist_id").eq("venue_id",venue).eq("storage_path",storagePath).maybeSingle();
          if(lookupError)return respond(fail("Could not verify whether this upload was saved. Refresh the library."),409);
          if(existing){
            if(existing.artist_id!==(artistId??null))return respond(fail("This visual is already saved with a different assignment."),409);
            return respond({ok:true,sceneId:existing.id,message:"This visual is already in the library."});
          }
          const media={title:saved.data.title,mediaKind:ext==="mp4"?"video":"image",storagePath,publicUrl:bucket.getPublicUrl(storagePath).data.publicUrl};
          const added=artistId?await saveArtistLedMediaAction({...media,artistId}):
            await createLedMediaSceneAction({...media,id:saved.data.id,sizeBytes,mediaType:contentType});
          result=added.ok?{ok:true,message:"Saved to the media library. Nothing was taken to the wall.",sceneId:("sceneId" in added ? added.sceneId : saved.data.id)}:added;
        }
      }
      else if(operation === "scene") result = approved ? await station.activateServerStationSceneAction({sceneId:input.sceneId}) : await activateLedWallSceneAction({sceneId:input.sceneId});
      else if(operation === "playlist") result = approved ? await station.activateServerStationSceneAction({playlistId:input.playlistId}) : await activateLedPlaylistAction({playlistId:input.playlistId});
      else if(operation === "resume") result = approved ? await station.activateServerStationSceneAction({resumeNormal:true}) : await activateDefaultAdRollAction();
      else if (operation === "pair") result = await createDisplayPairingCodeAction({kind:"led_runner"});
      else if (operation === "playlistItems") {
        const id=uuid.safeParse(input.playlistId);
        if(id.success){const rows=await listStaffLedPlaylistItems(db,venue,id.data);result=rows.error?fail(rows.error):{ok:true,items:rows.items};}
        else result=fail("Choose a playlist.");
      } else if(operation==="createPlaylist") result=await createLedPlaylistAction(input);
      else if(operation==="addItem") result=await addLedPlaylistItemAction(input);
      else if(operation==="updateItem") result=await updateLedPlaylistItemAction(input);
      else if(operation==="reorderItems") result=await reorderLedPlaylistItemsAction(input);
      else if(operation==="removeItem"&&uuid.safeParse(input.id).success) result=await archiveLedPlaylistItemAction(String(input.id));
      break;
    }
    case "server": result = {ok:true,wall:await getServerStationWallStatus(db,venue),modules:actor.modules}; break;
    case "timer":
      if(operation==="start")result=await startLedWallTimerAction(input);
      else if(operation==="control")result=await controlLedWallTimerAction(input);
      else {const {data,error}=await db.from("led_wall_timers").select("active,mode,label,duration_ms,started_at,accumulated_paused_ms,paused_at,updated_at").eq("venue_id",venue).maybeSingle();result=error?fail(error.message):{ok:true,timer:ledTimerFromRow(data),serverNow:new Date().toISOString()};}
      break;
    case "events": result=await station.listServerStationEventsAction(input);break;
    case "active":
      if(operation==="read")result=await station.listActiveServerStationItemsAction();
      else if(operation==="remove")result=await station.removeServerStationItemAction(input);
      else if(operation==="extend")result=await station.extendServerStationItemAction(input);
      else result=await station.cancelServerStationOverrideAction();
      break;
    case "youtube":
      if(operation==="read")result=await station.listServerStationYoutubeLibraryAction();
      else if(operation==="play")result=await station.playYoutubeOnWallAction(input);
      else if(operation==="cancel")result=await station.cancelServerStationOverrideAction();
      // Favorites are read-only until their exact library command is ported.
      break;
    case "performances":
      if(operation==="read")result=await performances.listStationPublishedPerformancesAction();
      else if(operation==="play"&&uuid.safeParse(input.recordingRowId).success)result=await performances.playStationPublishedPerformanceAction({recordingRowId:String(input.recordingRowId)});
      else if(operation==="pause")result=await performances.pauseStationPerformanceAction();
      else if(operation==="resume")result=await performances.resumeStationPerformanceAction();
      else if(operation==="stop")result=await performances.stopStationPerformanceAction();
      else if(operation==="seek"&&typeof input.deltaSeconds==="number")result=await performances.seekStationPerformanceRelativeAction(input.deltaSeconds);
      else if(operation==="mute"&&typeof input.muted==="boolean")result=await performances.setStationPerformanceMutedAction(input.muted);
      else if(operation==="volume"&&typeof input.volume==="number")result=await performances.setStationPerformanceVolumeAction({volume:input.volume});
      break;
    case "food":
      if(operation==="read"){
        const parsed=z.object({query:z.string().max(75).optional()}).safeParse(input);
        if(parsed.success)result=await food.loadFoodChallengeBoardAction(parsed.data);
      }else if(operation==="start")result=await food.startFoodChallengeAction(input);
      else if(operation==="control")result=await food.controlFoodChallengeTimerAction(input);
      else if(operation==="result")result=await food.recordFoodChallengeResultAction(input);
      break;
    case "upload":
    case "message":
    case "birthday":
    case "specials": {
      if(module==="upload"&&operation==="read"){result=await station.listServerStationUploadLibraryAction();break;}
      if(module==="upload"&&operation==="take"){result=await station.setUploadLibraryItemOnWallAction(input);break;}
      const prefix = module==="upload" ? "server-upload" : "server";
      if(operation==="prepare"){
        const type=z.enum(["image/png","image/jpeg","image/webp"]).safeParse(input.contentType??"image/png");
        if(!type.success){result=fail("Choose PNG, JPEG or WebP.");break;}
        const grant=await station.prepareServerStationGraphicUploadAction({prefix,contentType:type.data});
        const env=getPublicSupabaseEnv();
        if(!grant.ok){result=grant;break;}
        if(!env){result=fail("Storage unavailable.");break;}
        const target=new URL(env.url.replace(/\/$/,"")+"/storage/v1/object/upload/sign/screen-ads/"+grant.path.split("/").map(encodeURIComponent).join("/"));
        if(target.protocol!=="https:"){result=fail("Secure upload storage unavailable.");break;}
        target.searchParams.set("token",grant.token);
        result={ok:true,uploadUrl:target.toString(),publicKey:env.anonKey,storagePath:grant.storagePath,contentType:grant.contentType};
        break;
      }
      // Never trust a client-supplied URL. Only the venue's generated upload paths
      // can be published, and a real stored object must exist there.
      const storagePath=typeof input.storagePath==="string"?input.storagePath:"";
      const pathPrefix=venue+"/led/"+prefix+"-";
      if(!storagePath.startsWith(pathPrefix)||!/^([a-f0-9-]{36})\.(png|jpg|webp)$/i.test(storagePath.slice(pathPrefix.length))){
        result=fail("Upload path is invalid.");break;
      }
      const admin=createServiceRoleClient();
      if(!admin){result=fail("Storage unavailable.");break;}
      const exists=await admin.storage.from("screen-ads").info(storagePath);
      if(exists.error||!exists.data){result=fail("Upload has not finished.");break;}
      const publicUrl=admin.storage.from("screen-ads").getPublicUrl(storagePath).data.publicUrl;
      if(module==="upload"){
        result=await station.saveServerStationUploadToLibraryAction({title:input.title,publicUrl,storagePath,mediaKind:"image"});
      }else{
        const kind=module==="birthday"?"birthday":module==="message"?"message":input.kind==="drink_special"?"drink_special":"food_special";
        result=await station.publishServerStationGraphicAction({kind,title:input.title,subtitle:input.subtitle,price:input.price,templateId:"classic",durationPreset:input.durationPreset,mode:input.mode,publicUrl,storagePath});
      }
      break;
    }
    case "cameras": {
      const [sources,devices]=await Promise.all([listCameraSources(db,venue),listCameraDevices(db,venue)]);
      result=sources.error||devices.error?fail(sources.error||devices.error||"Camera connection unavailable."):{ok:true,canOperate:canOperateCameras(context.role),sources:sources.cameras.map(s=>({id:s.id,title:s.title,online:s.online,protocol:s.protocol,supportsPtz:s.supportsPtz,supportsPresets:s.supportsPresets,isProgramOutput:s.isProgramOutput})),devices:devices.devices.map(d=>({label:d.label,online:d.online,remoteControlEnabled:d.remoteControlEnabled}))};break;
    }
    case "production": {
      if(!canViewProduction(context.role)){result=fail("Production access is not available.");break;}
      if(operation==="refresh") {result=await refreshEcammAction();break;}
      if(operation==="scene"&&typeof input.id==="string"&&input.id.length<=200){result=await enqueueEcammCallAction("setScene",{id:input.id});break;}
      const data=await getVenueProductionDeviceStatus(db,venue);
      result=data.error?fail(data.error):{ok:true,canControl:authorizeProductionControl(context.role).allowed,status:data.status?{connectionPhase:data.status.connection_phase,scene:data.status.current_scene_label,reportedAt:data.status.reported_at,broadcast:data.status.broadcast_inference,viewers:data.status.viewers}:null,scenes:data.live?.lists?.scenes??[]};break;
    }
    case "admin":result={ok:true,account:{name:actor.name,role:actor.role,modules:actor.modules},venue:context.venue.name};break;
  }
  return respond(result);
}

export async function POST(request: Request) {
  const token=desktopBearer(request);
  if(!token)return respond(fail("Sign in to FloBama OS."),401);
  const origin=request.headers.get("origin");
  if(origin&&origin!==new URL(request.url).origin)return respond(fail("Invalid origin."),403);
  if(!request.headers.get("content-type")?.startsWith("application/json"))return respond(fail("Invalid request."),400);
  const raw=await request.text().catch(()=>"");
  if(raw.length>16000)return respond(fail("Request too large."),413);
  let body:unknown;try{body=JSON.parse(raw)}catch{return respond(fail("Invalid request."),400)}
  const parsed=envelope.safeParse(body);
  if(!parsed.success||!isDesktopVenueOperation(parsed.data.module,parsed.data.operation))return respond(fail("Unknown venue operation."),400);
  try{return await withDesktopAccessToken(token,()=>execute(parsed.data))}
  catch{return respond(fail("The venue service did not complete this request. Refresh state before retrying a command."),503);}
}
