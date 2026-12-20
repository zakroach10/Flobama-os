import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { canViewBandCosts } from "@/lib/auth/band-costs";
import { hasMenu, isWallOpsShell, type StaffMenuId } from "@/lib/auth/menus";
import {
  canConfigureCameraConnector,
  canConfigureLedWall,
  canManageProgramming,
  canManageStaff,
  canOperateCameras,
  canViewProduction,
} from "@/lib/auth/permissions";
import type { StaffContext } from "@/lib/auth/staff";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import type { Database } from "@/lib/database.types";

type Staff = Extract<StaffContext, { status: "ok" }>;

export type FloStaffToolResult = {
  ok: boolean;
  reply: string;
  href?: string;
  hrefLabel?: string;
  changed?: boolean;
};

type Destination = {
  aliases: RegExp;
  menu: StaffMenuId;
  href: string;
  label: string;
  reply: string;
  allowed?: (staff: Staff) => boolean;
};

const isWallControlLogin = (staff: Staff) =>
  isWallOpsAccount({ email: staff.email, userId: staff.userId, wallOpsUserId: staff.venue.wall_ops_user_id });

const destinations: readonly Destination[] = [
  {
    aliases: /^(?:(?:see|view|find|check|track) )?(?:artist costs?|band costs?|artist payments?|band payments?|cost analytics|calendar history)$/,
    menu: "programming", href: "/programming/history", label: "Artist Costs",
    reply: "Open Artist Costs to filter by artist and date. Calendar quotes are listed separately from verified payments.",
    allowed: canViewBandCosts,
  },
  {
    aliases: /^(?:add|create|schedule) (?:a |an |a new |new )?(?:show|event|gig)$/,
    menu: "programming", href: "/programming?addEvent=1", label: "Add Event",
    reply: "Open Add Event to enter the show details and save your draft.",
    allowed: (staff) => canManageProgramming(staff.role),
  },
  {
    aliases: /^(?:media library|wall media|upload library|(?:view|manage|browse|delete) (?:my |the )?(?:media|wall graphics|uploads))$/,
    menu: "screens", href: "/screens/media", label: "Media Library",
    reply: "Open Media Library to find, preview, and manage uploaded graphics and videos.",
    allowed: (staff) => canConfigureLedWall(staff.role) && !isWallOpsShell(staff.menus),
  },
  {
    aliases: /^(?:camera settings|room cam settings|camera setup|ptz settings|(?:rename|set up|connect) (?:a |the )?(?:camera|room cam)|(?:save|name|set up) (?:a |the )?(?:camera |ptz )?presets?)$/,
    menu: "settings", href: "/settings?section=cameras", label: "Room Cam Settings",
    reply: "Open Room Cam Settings to connect the booth Mac and name cameras and saved shots.",
    allowed: (staff) => canConfigureCameraConnector(staff.role) && !isWallControlLogin(staff),
  },
  {
    aliases: /^(?:job positions?|staff (?:and|&) access|staff settings|(?:manage|add) staff|(?:set|manage|change) (?:staff )?permissions)$/,
    menu: "settings", href: "/settings?section=staff", label: "Staff & access",
    reply: "Open Staff & access to manage Job Positions and assign one to each staff member.",
    allowed: (staff) => canManageStaff(staff.role) && !isWallControlLogin(staff),
  },
  {
    aliases: /^(?:room cam|room view|cameras?|(?:watch|view|open) (?:the )?(?:live camera|live feed|room (?:cam|view)))$/,
    menu: "cameras", href: "/cameras", label: "Room Cam",
    reply: "Open Room Cam to watch the venue feed.",
    allowed: (staff) => canOperateCameras(staff.role) && !isWallControlLogin(staff),
  },
  {
    aliases: /^(?:artists?|artist profiles?|artist visuals?|(?:add|attach|link) (?:an? |the )?(?:led )?(?:graphic|visual|visualizer) to (?:an? |the )?artists?)$/,
    menu: "artists", href: "/artists", label: "Artists",
    reply: "Open Artists and pick an artist to see their profile, shows, and LED graphics.",
  },
  { aliases: /^(?:show schedule|shows|events|programming|event calendar|calendar)$/, menu: "programming",
    href: "/programming", label: "Show Schedule", reply: "Open Show Schedule to see and find events." },
  { aliases: /^(?:booking|booking requests?|booking submissions?)$/, menu: "booking",
    href: "/booking/submissions", label: "Booking", reply: "Open Booking to review incoming requests." },
  { aliases: /^(?:led wall|screens|wall controls|ad roll|wall playlists?)$/, menu: "screens",
    href: "/screens", label: "LED Wall", reply: "Open LED Wall to see the wall controls, graphics, and playlists." },
  { aliases: /^(?:server station)$/, menu: "server",
    href: "/server", label: "Server Station", reply: "Open Server Station to see the controls available to your account." },
  { aliases: /^(?:dashboard|home|today)$/, menu: "dashboard",
    href: "/dashboard", label: "Dashboard", reply: "Open Dashboard for today’s venue overview." },
  { aliases: /^(?:settings|my account|account settings)$/, menu: "settings",
    href: "/settings", label: "Settings", reply: "Open Settings to manage your account and available setup options." },
  { aliases: /^(?:social|social planner|social media)$/, menu: "social",
    href: "/social", label: "Social", reply: "Open Social for the venue’s social tools." },
  { aliases: /^(?:production|production controls)$/, menu: "production",
    href: "/production", label: "Production", reply: "Open Production for backstage controls.",
    allowed: (staff) => canViewProduction(staff.role) },
];

const reply = (ok: boolean, text: string): FloStaffToolResult => ({ ok, reply: text });

/** Only recognized navigation questions return a link. No model or database calls. */
export function getFloNavigationReply(message: string, staff: Staff): FloStaffToolResult | null {
  const text = message.trim().toLowerCase().replace(/\s+/g, " ").replace(/[?!.]+$/, "");
  const match = /^(?:(?:where (?:is|are|can i (?:find|see|view)|do i(?: (?:find|see|view))?)|how (?:do|can) i(?: (?:get to|open|find))?|(?:please )?(?:open|go to|take me to|show me (?:where to find|where to go for))) )(.+)$/.exec(text);
  if (!match) return null;
  const target = match[1]!.replace(/^(?:the |my )/, "");
  const destination = destinations.find(({ aliases }) => aliases.test(target));
  if (!destination) return null;
  if (!hasMenu(staff.menus, destination.menu) || destination.allowed?.(staff) === false) {
    return reply(false, "That page isn’t available to your account.");
  }
  return { ok: true, reply: destination.reply, href: destination.href, hrefLabel: destination.label };
}

type AttachCommand = { graphic: string; artist: string };
type QueryResult<T> = { rows: T[]; failed?: boolean };
type ActiveArtist = { id: string; venue_id: string; name: string; archived_at: string | null };
type Graphic = Pick<Database["public"]["Tables"]["led_wall_scenes"]["Row"],
  "id" | "venue_id" | "title" | "kind" | "media_kind" | "storage_path" | "public_url" | "artist_id" | "enabled">;
type LinkableGraphic = Graphic & { storage_path: string; public_url: string };

type GraphicStore = {
  findArtists: (venue: string, name: string) => Promise<QueryResult<ActiveArtist>>;
  findGraphics: (venue: string, name: string) => Promise<QueryResult<Graphic>>;
  isManagedLedFile: (venue: string, file: LinkableGraphic) => boolean;
  link: (venue: string, artist: ActiveArtist, scene: LinkableGraphic) => Promise<boolean>;
};

/** Require one explicit imperative; quoting makes titles with "to" unambiguous. */
export function parseFloAttachGraphic(message: string): AttachCommand | "clarify" | null {
  const text = message.trim().replace(/[“”]/g, '"');
  if (!/^(?:please\s+)?(?:attach|link)\b/i.test(text)) return null;
  if (text.includes("?") || /[\r\n;]/.test(text) || /\b(?:\w+:\/\/|www\.)/i.test(text)) return "clarify";
  const match = /^(?:please\s+)?(?:attach|link)\s+(?:the\s+)?(?:(?:led\s+)?(?:graphic|visual|visualizer)\s+)?("[^"]+"|[^"]+?)\s+to\s+(?:artist\s+)?("[^"]+"|[^"]+?)\.?$/i.exec(text);
  if (!match) return "clarify";
  const graphic = match[1]!.replace(/^"|"$/g, "").trim();
  const artist = match[2]!.replace(/^"|"$/g, "").trim();
  if (!graphic || !artist || graphic.length > 160 || artist.length > 160 ||
      /\s(?:and then|then|and also)\s/i.test(graphic + " " + artist) ||
      (!match[1]!.startsWith('"') && /\bto\s/i.test(graphic)) ||
      (!match[2]!.startsWith('"') && /\bto\s/i.test(artist))) return "clarify";
  return { graphic, artist };
}

const nameKey = (name: string) => name.trim().toLowerCase();

/** Testable core. A scoped, signed-in server client is used by the production adapter below. */
export async function handleFloAttachGraphic(
  message: string,
  staff: Staff,
  store: GraphicStore,
): Promise<FloStaffToolResult | null> {
  const command = parseFloAttachGraphic(message);
  if (command === null) return null;
  if (!canConfigureLedWall(staff.role) || isWallControlLogin(staff) ||
      !hasMenu(staff.menus, "artists") || !hasMenu(staff.menus, "screens")) {
    return reply(false, "Attaching existing wall graphics requires a venue admin with Artists and LED Wall access.");
  }
  if (command === "clarify") return reply(false, 'Say: Attach graphic "graphic title" to artist "artist name". Use a graphic already in LED Wall.');
  const venue = staff.venue.id;
  const [artistResults, graphicResults] = await Promise.all([
    store.findArtists(venue, command.artist),
    store.findGraphics(venue, command.graphic),
  ]);
  if (artistResults.failed || graphicResults.failed) return reply(false, "I couldn’t check the artist and graphic. Nothing was changed.");
  const artists = artistResults.rows.filter((row) =>
    row.venue_id === venue && !row.archived_at && nameKey(row.name) === nameKey(command.artist));
  const graphics = graphicResults.rows.filter((row) =>
    row.venue_id === venue && row.enabled && row.kind === "media" &&
    (row.media_kind === "image" || row.media_kind === "video") && nameKey(row.title) === nameKey(command.graphic));
  if (artists.length > 1) return reply(false, "More than one active artist has that name. Open Artists to check which profile should get the graphic. Nothing was changed.");
  if (graphics.length > 1) return reply(false, "More than one enabled wall graphic has that title. Rename one in LED Wall so it has a unique title, then ask again. Nothing was changed.");
  const artist = artists[0];
  const graphic = graphics[0];
  if (!artist) return reply(false, "I couldn’t find an active artist with that exact name. Nothing was changed.");
  if (!graphic) return reply(false, "I couldn’t find an enabled LED graphic with that exact title. Nothing was changed.");
  if (graphic.artist_id && graphic.artist_id !== artist.id) {
    return reply(false, "That graphic already belongs to another artist. I haven’t moved or copied it.");
  }
  if (graphic.artist_id === artist.id) return reply(true, `“${graphic.title}” is already attached to ${artist.name}. Nothing was changed.`);
  if (!graphic.storage_path || !graphic.public_url ||
      !store.isManagedLedFile(venue, { ...graphic, storage_path: graphic.storage_path, public_url: graphic.public_url })) {
    return reply(false, "I can only attach files already uploaded to this venue’s LED Wall. Nothing was changed.");
  }
  if (!await store.link(venue, artist, { ...graphic, storage_path: graphic.storage_path, public_url: graphic.public_url })) {
    return reply(false, "I couldn’t attach that graphic. Check the artist and graphic in FloBama OS before trying again.");
  }
  return { ok: true, changed: true,
    reply: `Attached “${graphic.title}” to ${artist.name}. I didn’t send anything to the wall.`,
    href: `/artists/${encodeURIComponent(artist.id)}`, hrefLabel: "Open artist" };
}

const escapePattern = (name: string) => name.replace(/[\\%_*]/g, (letter) => "\\" + letter);

export async function runFloAttachGraphic(
  message: string,
  staff: Staff,
  db: SupabaseClient<Database>,
) {
  const result = await handleFloAttachGraphic(message, staff, {
    async findArtists(venue, name) {
      const { data, error } = await db.from("artists").select("id,venue_id,name,archived_at")
        .eq("venue_id", venue).is("archived_at", null).ilike("name", escapePattern(name)).limit(2);
      return { rows: data ?? [], failed: Boolean(error) };
    },
    async findGraphics(venue, name) {
      const { data, error } = await db.from("led_wall_scenes")
        .select("id,venue_id,title,kind,media_kind,storage_path,public_url,artist_id,enabled")
        .eq("venue_id", venue).eq("enabled", true).eq("kind", "media").in("media_kind", ["image", "video"])
        .ilike("title", escapePattern(name)).limit(2);
      return { rows: data ?? [], failed: Boolean(error) };
    },
    isManagedLedFile(venue, file) {
      const prefix = `${venue}/led/`;
      const path = file.storage_path;
      return path.startsWith(prefix) && /^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|heic|heif|mp4)$/i.test(path.slice(prefix.length)) &&
        db.storage.from("screen-ads").getPublicUrl(path).data.publicUrl === file.public_url;
    },
    async link(venue, artist, scene) {
      // Link in place: the file and scene stay intact for existing playlists.
      // A second request or concurrent manual assignment cannot steal the graphic.
      const { data, error } = await db.from("led_wall_scenes").update({ artist_id: artist.id })
        .eq("venue_id", venue).eq("id", scene.id).is("artist_id", null).eq("enabled", true)
        .eq("title", scene.title).eq("kind", "media").in("media_kind", ["image", "video"])
        .eq("storage_path", scene.storage_path)
        .eq("public_url", scene.public_url).select("id").maybeSingle();
      return !error && data?.id === scene.id;
    },
  });
  if (result?.changed && result.href) {
    revalidatePath("/artists");
    revalidatePath(result.href);
    revalidatePath("/screens");
  }
  return result;
}
