"use server";

import { z } from "zod";
import { saveArtistAction, saveEventAction, type ActionResult } from "@/actions/records";
import { activateDefaultAdRollAction } from "@/actions/artist-led";
import { activateLedWallSceneAction } from "@/actions/led-wall";
import { activateLedPlaylistAction } from "@/actions/led-playlists";
import { activateServerStationSceneAction, playYoutubeOnWallAction } from "@/actions/server-station";
import { getStaffContext, type StaffContext } from "@/lib/auth/staff";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { lookupFloEvents } from "@/lib/assistant/event-lookup";
import { answerAssistantBandCosts } from "@/lib/assistant/band-costs";
import { getFloNavigationReply, runFloAttachGraphic } from "@/lib/assistant/staff-tools";
import { showStaffAssistant } from "@/lib/assistant/access";
import { completeAssistantPlan } from "@/lib/assistant/openai";
import {
  EVENT_LOOKUP_REPLY_PREFIX,
  eventRecordToFormInput,
  fillEventWindow,
  latestUserText,
  listingResultMessage,
  matchAssistantEvent,
  matchCatalogItem,
  normalizeTicketUrl,
  normalizeWebsite,
  prepareAssistantPlan,
  sanitizeConversation,
  type AssistantCatalog,
  type AssistantEventRecord,
  type AssistantPlan,
} from "@/lib/assistant/plan";
import { authorizeLedWallActivate, canManageProgramming } from "@/lib/auth/permissions";
import { artistNameMatches } from "@/lib/queries/artists";
import { artistNames, getEventById, searchEvents } from "@/lib/queries/events";
import { listStaffLedPlaylists } from "@/lib/queries/led-playlists";
import { getLedWallRuntime, listLedWallScenes } from "@/lib/queries/led-wall";
import { getServerStationGate } from "@/lib/server-station/context";
import { listServerApprovedScenes } from "@/lib/server-station/scenes";
import { getServerStationSettings } from "@/lib/server-station/settings";
import { getServerStationWallStatus } from "@/lib/server-station/wall-status";
import { getOpenAiConfig } from "@/lib/env";
import { formatVenueDateTime } from "@/lib/timezone";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { parseYoutubeVideoUrl } from "@/lib/screens/youtube";

export type AssistantActionResult = {
  ok: boolean;
  reply: string;
  href?: string;
  hrefLabel?: string;
  changed?: boolean;
};

const requestSchema = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string() })).max(20),
});

function failureText(result: ActionResult): string {
  const detail = result.fieldErrors
    ? Object.values(result.fieldErrors)
        .flat()
        .find((message) => message.trim())
    : null;
  return detail ? `${result.message} ${detail}` : result.message;
}

async function loadCatalog(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  timeZone: string,
  permissions: { canProgram: boolean; canCreateArtist: boolean; canReadSchedule: boolean; canReadWall: boolean; canChangeWall: boolean; canPlayYoutube: boolean },
): Promise<AssistantCatalog> {
  const now = new Date().toISOString();
  const [artistRes, eventRes, sceneRes, playlistRes, runtimeRes] = await Promise.all([
    permissions.canReadSchedule || permissions.canCreateArtist ? supabase
      .from("artists")
      .select("id, name")
      .eq("venue_id", venueId)
      .is("archived_at", null)
      .order("name", { ascending: true })
      .limit(300) : Promise.resolve({data:[],error:null}),
    permissions.canReadSchedule ? searchEvents(
      supabase,
      venueId,
      {
        window: "upcoming",
        query: "",
        status: "all",
        eventType: "all",
        fromDate: null,
        toDate: null,
        page: 1,
        pageSize: 40,
        timeZone,
      },
      now,
    ) : Promise.resolve({events:[],error:null}),
    permissions.canReadWall ? listLedWallScenes(supabase, venueId) : Promise.resolve({scenes:[],error:null}),
    permissions.canReadWall ? listStaffLedPlaylists(supabase, venueId) : Promise.resolve({playlists:[],error:null}),
    permissions.canReadWall ? getLedWallRuntime(supabase, venueId) : Promise.resolve({runtime:null}),
  ]);

  const notes: string[] = [];
  if (artistRes.error) notes.push("Artist directory could not be loaded.");
  if (eventRes.error) notes.push("Upcoming events could not be loaded.");
  if (sceneRes.error) notes.push("LED scenes could not be loaded.");
  if (playlistRes.error) notes.push("LED playlists could not be loaded.");

  const scenes = (sceneRes.scenes ?? [])
    .filter((scene) => scene.enabled)
    .slice(0, 80)
    .map((scene) => ({ id: scene.id, name: scene.title }));
  const playlists = playlistRes.playlists.slice(0, 30).map((playlist) => ({
    id: playlist.id,
    name: playlist.name,
  }));
  const activeScene = scenes.find((scene) => scene.id === runtimeRes.runtime?.active_scene_id)?.name ?? null;
  const activePlaylist =
    playlists.find((playlist) => playlist.id === runtimeRes.runtime?.active_playlist_id)?.name ?? null;

  return {
    timeZone,
    nowLabel: formatVenueDateTime(now, timeZone, "cccc, LLL d, yyyy • h:mm a"),
    nowLocalDate: formatVenueDateTime(now,timeZone,"yyyy-MM-dd"),
    ...permissions,
    wall: { scene: activeScene, playlist: activePlaylist },
    scenes,
    playlists,
    artists: (artistRes.data ?? []).map((artist) => ({ id: artist.id, name: artist.name })),
    events: eventRes.events.map((event) => ({
      id: event.id,
      name: event.title,
      title: event.title,
      when: formatVenueDateTime(event.starts_at, timeZone, "ccc, LLL d, h:mm a"),
      status: event.status,
      visibility: event.visibility,
      artists: artistNames(event),
    })),
    notes,
  };
}

async function resolveArtistIds(
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  catalog: AssistantCatalog,
  names: string[],
  createMissing: boolean,
): Promise<{ ok: true; ids: string[]; created: string[] } | { ok: false; message: string }> {
  const ids: string[] = [];
  const created: string[] = [];
  for (const name of names) {
    const known = matchCatalogItem(catalog.artists, name, "artist");
    if (known.ok) {
      ids.push(known.item.id);
      continue;
    }
    if (known.message.startsWith("Several")) return { ok: false, message: known.message };
    if (!createMissing) {
      return {
        ok: false,
        message: `${known.message} Say add artist ${name.trim()} and I will create them.`,
      };
    }
    const duplicates = await artistNameMatches(supabase, venueId, name);
    if (duplicates.error) return { ok: false, message: duplicates.error };
    if (duplicates.matches.length === 1) {
      ids.push(duplicates.matches[0].id);
      continue;
    }
    if (duplicates.matches.length > 1) {
      return {
        ok: false,
        message: `Several artists match “${name.trim()}”: ${duplicates.matches
          .map((artist) => artist.name)
          .join(", ")}.`,
      };
    }
    const saved = await saveArtistAction({ name: name.trim(), genre: "", bio: "", websiteUrl: "" });
    if (!saved.ok || !saved.id) return { ok: false, message: failureText(saved) };
    ids.push(saved.id);
    created.push(name.trim());
    catalog.artists.push({ id: saved.id, name: name.trim() });
  }
  return { ok: true, ids, created };
}

type WallCommands = {
  showScene: (sceneId: string) => Promise<{ ok: boolean; message: string }>;
  showPlaylist: (playlistId: string) => Promise<{ ok: boolean; message: string }>;
  resumeHouseAds: () => Promise<{ ok: boolean; message: string }>;
  playYoutube: (url: string) => Promise<{ ok: boolean; message: string }>;
};

const staffWallCommands: WallCommands = {
  showScene: (sceneId) => activateLedWallSceneAction({ sceneId }),
  showPlaylist: (playlistId) => activateLedPlaylistAction({ playlistId }),
  resumeHouseAds: () => activateDefaultAdRollAction(),
  playYoutube: (url) => playYoutubeOnWallAction({ url }),
};

const stationWallCommands: WallCommands = {
  showScene: (sceneId) => activateServerStationSceneAction({ sceneId }),
  showPlaylist: (playlistId) => activateServerStationSceneAction({ playlistId }),
  resumeHouseAds: () => activateServerStationSceneAction({ resumeNormal: true }),
  playYoutube: (url) => playYoutubeOnWallAction({ url }),
};

async function executePlan(
  plan: AssistantPlan,
  catalog: AssistantCatalog,
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  wall: WallCommands,
): Promise<AssistantActionResult> {
  if (
    (plan.action === "create_artist" && !(catalog.canCreateArtist ?? catalog.canProgram)) ||
    ((plan.action === "create_event" || plan.action === "update_listing") && !catalog.canProgram)
  ) {
    return {
      ok: false,
      reply: "Your account doesn’t have permission to make that change.",
    };
  }
  if (
    (plan.action === "show_scene" || plan.action === "show_playlist" || plan.action === "resume_house_ads") &&
    !catalog.canChangeWall
  ) {
    return { ok: false, reply: "This login cannot change the LED wall." };
  }
  if (plan.action === "play_youtube" && !catalog.canPlayYoutube) {
    return { ok: false, reply: "Playing YouTube on the wall needs an admin or manager login." };
  }

  if (plan.action === "none") {
    return { ok: true, reply: plan.reply, changed: false };
  }

  if (plan.action === "create_artist") {
    if (!plan.artist) return { ok: false, reply: "Tell me the artist name to add." };
    const existing = matchCatalogItem(catalog.artists, plan.artist.name, "artist");
    if (existing.ok) {
      return {
        ok: true,
        reply: `${existing.item.name} is already in the artist directory.`,
        href: `/artists/${existing.item.id}`,
        hrefLabel: "Open artist",
        changed: false,
      };
    }
    if (existing.message.startsWith("Several")) return { ok: false, reply: existing.message };
    const duplicates = await artistNameMatches(supabase, venueId, plan.artist.name);
    if (duplicates.error) return { ok: false, reply: duplicates.error };
    if (duplicates.matches.length === 1) {
      return {
        ok: true,
        reply: `${duplicates.matches[0].name} is already in the artist directory.`,
        href: `/artists/${duplicates.matches[0].id}`,
        hrefLabel: "Open artist",
        changed: false,
      };
    }
    const website = normalizeWebsite(plan.artist.websiteUrl);
    const saved = await saveArtistAction({
      name: plan.artist.name,
      genre: plan.artist.genre ?? "",
      bio: plan.artist.bio ?? "",
      websiteUrl: website,
    });
    if (!saved.ok || !saved.id) return { ok: false, reply: failureText(saved) };
    const websiteNote = plan.artist.websiteUrl && !website ? " I left the website off because it was not a link." : "";
    return {
      ok: true,
      reply: `${saved.message}${websiteNote}`,
      href: `/artists/${saved.id}`,
      hrefLabel: "Open artist",
      changed: true,
    };
  }

  if (plan.action === "create_event") {
    if (!plan.event) return { ok: false, reply: "Tell me the show name, date, and start time." };
    const window = fillEventWindow(
      plan.event.startDate,
      plan.event.startTime,
      plan.event.endDate,
      plan.event.endTime,
      catalog.timeZone,
    );
    if ("error" in window) return { ok: false, reply: window.error };
    const artists = await resolveArtistIds(
      supabase,
      venueId,
      catalog,
      plan.event.artistNames,
      plan.event.createMissingArtists && (catalog.canCreateArtist ?? catalog.canProgram),
    );
    if (!artists.ok) return { ok: false, reply: artists.message };
    const ticketUrl = normalizeTicketUrl(plan.event.ticketUrl);
    const saved = await saveEventAction({
      title: plan.event.title,
      eventType: plan.event.eventType,
      startDate: window.startDate,
      startTime: window.startTime,
      endDate: window.endDate,
      endTime: window.endTime,
      locationLabel: plan.event.locationLabel ?? "",
      publicDescription: plan.event.publicDescription ?? "",
      internalNotes: "",
      status: plan.event.status,
      visibility: plan.event.visibility,
      featured: plan.event.featured,
      isTicketed: Boolean(ticketUrl),
      ticketUrl,
      coverLabel: plan.event.coverLabel ?? "",
      artistIds: artists.ids,
      timeZone: catalog.timeZone,
    });
    if (!saved.ok || !saved.id) return { ok: false, reply: failureText(saved) };
    const createdNote = artists.created.length ? ` Added ${artists.created.join(", ")} to the artist directory.` : "";
    const listing = listingResultMessage(plan.event.status, plan.event.visibility);
    return {
      ok: true,
      reply: `${plan.event.title} is on the schedule. ${listing}${createdNote}`,
      href: `/programming/${saved.id}`,
      hrefLabel: "Open event",
      changed: true,
    };
  }

  if (plan.action === "update_listing") {
    if (!plan.listing) return { ok: false, reply: "Tell me which event to publish, hide, or cancel." };
    const matched = matchAssistantEvent(catalog.events, plan.listing.title, plan.listing.when);
    if (!matched.ok) return { ok: false, reply: matched.message };
    const loaded = await getEventById(supabase, matched.event.id);
    if (loaded.error || !loaded.event || loaded.event.venue_id !== venueId) {
      return { ok: false, reply: loaded.error ?? "That event is not on this venue's schedule." };
    }
    const record: AssistantEventRecord = {
      title: loaded.event.title,
      event_type: loaded.event.event_type,
      starts_at: loaded.event.starts_at,
      ends_at: loaded.event.ends_at,
      location_label: loaded.event.location_label,
      public_description: loaded.event.public_description,
      internal_notes: loaded.event.internal_notes,
      status: loaded.event.status,
      visibility: loaded.event.visibility,
      featured: loaded.event.featured,
      is_ticketed: loaded.event.is_ticketed,
      ticket_url: loaded.event.ticket_url,
      cover_label: loaded.event.cover_label,
      artistIds: loaded.event.event_artists.map((row) => row.artist_id),
    };
    const nextStatus = plan.listing.status ?? record.status;
    const nextVisibility = plan.listing.visibility ?? record.visibility;
    const saved = await saveEventAction(
      eventRecordToFormInput(record, catalog.timeZone, {
        status: nextStatus,
        visibility: nextVisibility,
      }),
      loaded.event.id,
    );
    if (!saved.ok) return { ok: false, reply: failureText(saved) };
    return {
      ok: true,
      reply: `${loaded.event.title}: ${listingResultMessage(nextStatus, nextVisibility)}`,
      href: `/programming/${loaded.event.id}`,
      hrefLabel: "Open event",
      changed: true,
    };
  }

  if (plan.action === "show_scene") {
    if (!plan.wallName) return { ok: false, reply: "Tell me which LED scene to put on the wall." };
    const scene = matchCatalogItem(catalog.scenes, plan.wallName, "scene");
    if (!scene.ok) return { ok: false, reply: scene.message };
    const result = await wall.showScene(scene.item.id);
    return { ok: result.ok, reply: result.message, changed: result.ok };
  }

  if (plan.action === "show_playlist") {
    if (!plan.wallName) return { ok: false, reply: "Tell me which playlist to put on the wall." };
    const playlist = matchCatalogItem(catalog.playlists, plan.wallName, "playlist");
    if (!playlist.ok) return { ok: false, reply: playlist.message };
    const result = await wall.showPlaylist(playlist.item.id);
    return { ok: result.ok, reply: result.message, changed: result.ok };
  }

  if (plan.action === "resume_house_ads") {
    const result = await wall.resumeHouseAds();
    return { ok: result.ok, reply: result.message, changed: result.ok };
  }

  if (plan.action === "play_youtube") {
    if (!plan.youtubeUrl || !parseYoutubeVideoUrl(plan.youtubeUrl)) {
      return { ok: false, reply: "Paste a YouTube video link to play it on the wall." };
    }
    const result = await wall.playYoutube(plan.youtubeUrl);
    return { ok: result.ok, reply: result.message, changed: result.ok };
  }

  return { ok: true, reply: plan.reply, changed: false };
}

async function loadStationCatalog(
  client: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  timeZone: string,
  permissions: { canProgram: boolean; canChangeWall: boolean; canPlayYoutube: boolean },
): Promise<AssistantCatalog> {
  const now = new Date().toISOString();
  const [approved, wall, settingsRes] = await Promise.all([
    listServerApprovedScenes(client, venueId),
    getServerStationWallStatus(client, venueId),
    getServerStationSettings(client, venueId),
  ]);
  const notes: string[] = [];
  if (approved.error) notes.push(approved.error);
  return {
    timeZone,
    nowLabel: formatVenueDateTime(now, timeZone, "cccc, LLL d, yyyy • h:mm a"),
    ...permissions,
    canPlayYoutube: permissions.canPlayYoutube && settingsRes.settings.menus_enabled.youtube,
    wall: { scene: wall.currentlyPlaying || null, playlist: null },
    scenes: approved.scenes.map((scene) => ({ id: scene.id, name: scene.title })),
    playlists: approved.playlists.map((playlist) => ({ id: playlist.id, name: playlist.name })),
    artists: [],
    events: [],
    notes,
  };
}

async function completeAndExecute(
  catalog: AssistantCatalog,
  turns: ReturnType<typeof sanitizeConversation>,
  userText: string,
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>,
  venueId: string,
  wall: WallCommands,
  staffContext?: StaffContext,
): Promise<AssistantActionResult> {
  const openAi = getOpenAiConfig();
  if (!openAi) {
    return {
      ok: false,
      reply: "Flo’s chat is unavailable right now. Ask an admin to check setup.",
    };
  }
  const completed = await completeAssistantPlan(catalog, turns, { config: openAi });
  if (!completed.ok) return { ok: false, reply: completed.message };
  const plan = prepareAssistantPlan(completed.plan, userText);
  if (plan.action === "lookup_events") {
    if (staffContext?.status !== "ok") return {ok:false,reply:"This account doesn’t have access to Show Schedule."};
    if (!plan.eventLookup) return {ok:false,reply:"Tell me which event or date to look up."};
    const result = await lookupFloEvents(supabase,{
      venueId:staffContext.venue.id, menus:staffContext.menus, timeZone:staffContext.venue.timezone,
    },plan.eventLookup);
    return {...result,reply:result.ok ? EVENT_LOOKUP_REPLY_PREFIX+result.reply : result.reply};
  }
  if (plan.action === "lookup_band_costs") {
    if (!staffContext || !canViewBandCosts(staffContext)) {
      return { ok: false, reply: "Artist Costs are only available to authorized venue administrators." };
    }
    if (!plan.bandCosts) return { ok: false, reply: "Tell me the artist or date range you want to check." };
    return answerAssistantBandCosts(staffContext, plan.bandCosts);
  }
  return executePlan(plan, catalog, supabase, venueId, wall);
}

export async function askStaffAssistantAction(input: unknown): Promise<AssistantActionResult> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reply: "Send a short message." };
  const turns = sanitizeConversation(parsed.data.messages);
  const userText = latestUserText(turns);
  if (!userText) return { ok: false, reply: "Send a message to the assistant." };

  const context = await getStaffContext();

  if (context.status === "ok" && showStaffAssistant(context.menus, context.role)) {
    const guidance = getFloNavigationReply(userText, context);
    if (guidance) return guidance;
    const supabase = await createServerSupabaseClient();
    if (!supabase) return { ok: false, reply: "Flo is temporarily unavailable." };
    const graphicResult = await runFloAttachGraphic(userText, context, supabase);
    if (graphicResult) return graphicResult;
    const catalog = await loadCatalog(supabase, context.venue.id, context.venue.timezone, {
      canProgram: canManageProgramming(context.role) && context.menus.includes("programming"),
      canCreateArtist: canManageProgramming(context.role) && context.menus.includes("artists"),
      canReadSchedule: context.menus.includes("programming"),
      canReadWall: context.menus.includes("screens"),
      canChangeWall: authorizeLedWallActivate(context.role).allowed && context.menus.includes("screens"),
      canPlayYoutube: canManageProgramming(context.role) && context.menus.includes("screens"),
    });
    return completeAndExecute({
      ...catalog,
      canViewArtistCosts: canViewBandCosts(context),
      artistCostsDateCentral: formatVenueDateTime(new Date().toISOString(), "America/Chicago", "yyyy-MM-dd"),
    },
      turns, userText, supabase, context.venue.id, staffWallCommands, context);
  }

  const station = await getServerStationGate("access");
  if (station.ok) {
    const canProgram = context.status === "ok" && canManageProgramming(context.role) && context.menus.includes("programming");
    const catalog = await loadStationCatalog(station.writeClient, station.venueId, station.timeZone, {
      canProgram,
      canChangeWall: true,
      canPlayYoutube: true,
    });
    return completeAndExecute(catalog, turns, userText, station.writeClient, station.venueId, stationWallCommands);
  }

  if (context.status === "unconfigured") return { ok: false, reply: "Supabase is not configured." };
  if (context.status === "unauthenticated") return { ok: false, reply: "Sign in required." };
  if (context.status === "denied") return { ok: false, reply: "You do not have staff access." };
  if (context.status === "error") return { ok: false, reply: context.message };
  return { ok: false, reply: "The assistant is not available on this console." };
}
