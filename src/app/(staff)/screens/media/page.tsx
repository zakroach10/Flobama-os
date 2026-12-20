import Link from "next/link";
import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { canConfigureLedWall } from "@/lib/auth/permissions";
import { isWallOpsShell } from "@/lib/auth/menus";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MEDIA_GROUPS, MEDIA_GROUP_LABELS, groupLibraryRecords, readMediaSource, type LibraryRecord } from "@/lib/screens/media-library";

export const dynamic = "force-dynamic";
const BROWSE_PER_SOURCE = 250;
const SEARCH_PER_SOURCE = 2_000;
const RECORD_PAGE = 24;
const destinations = { wall: "/screens", vertical: "/screens?tab=vertical", specials: "/screens?tab=vertical", uploads: "/server" } as const;

export default async function MediaLibraryPage({ searchParams }: {
  searchParams: Promise<{ source?: string; q?: string; page?: string }>;
}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login?next=/screens/media");
  if (!canConfigureLedWall(context.role) || isWallOpsShell(context.menus)) redirect("/screens");
  const db = await createServerSupabaseClient();
  if (!db) redirect("/login?next=/screens/media");

  const params = await searchParams;
  const source = MEDIA_GROUPS.find((group) => group === params.source);
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const venue = context.venue.id;
  const perSource = query ? SEARCH_PER_SOURCE : BROWSE_PER_SOURCE;
  const [scenes, ads, specials, uploads, runtime, playlists, override] = await Promise.all([
    readMediaSource((from, to) => db.from("led_wall_scenes").select("id,title,kind,media_kind,storage_path,public_url,created_at,enabled,artist_id,server_approved")
      .eq("venue_id", venue).order("created_at", { ascending:false }).order("id", { ascending:false }).range(from, to), perSource),
    readMediaSource((from, to) => db.from("screen_ads").select("id,title,media_kind,storage_path,public_url,created_at,enabled,archived_at")
      .eq("venue_id", venue).order("created_at", { ascending:false }).order("id", { ascending:false }).range(from, to), perSource),
    readMediaSource((from, to) => db.from("menu_specials").select("id,title,media_kind,storage_path,public_url,created_at,enabled,archived_at")
      .eq("venue_id", venue).order("created_at", { ascending:false }).order("id", { ascending:false }).range(from, to), perSource),
    readMediaSource((from, to) => db.from("server_station_upload_library").select("id,title,media_kind,storage_path,public_url,created_at,removed_at,ends_at")
      .eq("venue_id", venue).order("created_at", { ascending:false }).order("id", { ascending:false }).range(from, to), perSource),
    db.from("led_wall_runtime").select("active_scene_id").eq("venue_id", venue).maybeSingle(),
    db.from("led_wall_playlist_items").select("scene_id").eq("venue_id", venue).limit(1001),
    db.from("led_wall_overrides").select("scene_id,previous_scene_id").eq("venue_id", venue).maybeSingle(),
  ]);
  const partialRows = [scenes, ads, specials, uploads].some((r) => r.error || r.truncated);
  const incompleteUses = [runtime, playlists, override].some((r) => r.error) || (playlists.data?.length ?? 0) > 1000;
  const playlistScenes = new Set((playlists.data ?? []).map((p) => p.scene_id));
  const now = new Date().toISOString();
  const rows: LibraryRecord[] = [
    ...(scenes.data ?? []).map((r): LibraryRecord => ({
      id:r.id,title:r.title,group:"wall",kind:r.media_kind ?? r.kind,path:r.storage_path,url:r.public_url,createdAt:r.created_at,
      state:r.enabled ? "Enabled" : "Disabled",
      uses:[
        runtime.data?.active_scene_id === r.id ? "Set as wall scene" : "",
        override.data?.scene_id === r.id || override.data?.previous_scene_id === r.id ? "Linked to a wall override" : "",
        playlistScenes.has(r.id) ? "In a wall playlist" : "",
        r.artist_id ? "Linked to an artist" : "",
        r.server_approved ? "Approved for Server Station" : "",
      ].filter(Boolean),
    })),
    ...(ads.data ?? []).map((r): LibraryRecord => ({
      id:r.id,title:r.title,group:"vertical",kind:r.media_kind,path:r.storage_path,url:r.public_url,createdAt:r.created_at,
      state:r.archived_at ? "Archived" : r.enabled ? "Enabled" : "Disabled",uses:[],
    })),
    ...(specials.data ?? []).map((r): LibraryRecord => ({
      id:r.id,title:r.title,group:"specials",kind:r.media_kind,path:r.storage_path,url:r.public_url,createdAt:r.created_at,
      state:r.archived_at ? "Archived" : r.enabled ? "Enabled" : "Disabled",uses:[],
    })),
    ...(uploads.data ?? []).map((r): LibraryRecord => ({
      id:r.id,title:r.title,group:"uploads",kind:r.media_kind,path:r.storage_path,url:r.public_url,createdAt:r.created_at,
      state:r.removed_at ? "Removed from uploads" : r.ends_at <= now ? "Expired" : "Available",uses:[],
    })),
  ].sort((a,b)=> b.createdAt.localeCompare(a.createdAt));
  const all = groupLibraryRecords(rows, (path) => db.storage.from("screen-ads").getPublicUrl(path).data.publicUrl);
  const items = all.filter((item) => (!source || item.records.some((r) => r.group === source)) &&
    (!query || item.records.some((r) => r.title.toLowerCase().includes(query.toLowerCase()))));
  const maxPage = Math.max(1, Math.ceil(items.length / RECORD_PAGE));
  const page = Math.min(maxPage, Math.max(1, Number.parseInt(params.page ?? "", 10) || 1));
  const nav = (n: number) => `/screens/media?${new URLSearchParams({ ...(source ? {source} : {}), ...(query ? {q:query} : {}), page:String(n) })}`;

  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-4 pb-4">
      <header className="space-y-2">
        <Link href="/screens" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">Back to LED Wall</Link>
        <h1 className="text-2xl font-semibold">Media Library</h1>
        <p className="text-sm text-muted-foreground">Find wall scenes and display media, preview uploaded files, and see where they’re used.</p>
        <Link href="/screens/media/originals" className="inline-flex min-h-11 max-w-full items-center rounded-md border px-3 py-1 text-sm font-medium wrap-anywhere">Manage private originals</Link>
      </header>
      <form className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] sm:gap-3">
        <label className="col-span-2 min-w-0 text-sm sm:col-span-1">Search by title<input className="mt-1 block min-h-11 w-full min-w-0 rounded-md border bg-background px-3 text-base sm:text-sm" type="search" name="q" defaultValue={query} maxLength={120} /></label>
        <label className="min-w-0 text-sm">Source<select className="mt-1 block min-h-11 w-full min-w-0 rounded-md border bg-background px-2 text-base sm:text-sm" name="source" defaultValue={source ?? ""}>
          <option value="">All sources</option>
          {MEDIA_GROUPS.map((g) => <option key={g} value={g}>{MEDIA_GROUP_LABELS[g]}</option>)}
        </select></label>
        <button type="submit" className="min-h-11 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground sm:px-4">Filter</button>
      </form>
      <p className="text-sm text-muted-foreground">{items.length} matching entries. Published and legacy media are protected here. Use Private originals for files uploaded there.</p>
      {partialRows && <p role="status" className="rounded-lg border p-3 text-sm">
        {query ? "Search is incomplete: some sources could not be read or had more than 2,000 records." : "Browse shows up to 250 recent records per source. Search by title to include older media. Some sources may be unavailable."}
      </p>}
      {incompleteUses && <p role="status" className="rounded-lg border p-3 text-sm">Some usage information is unavailable.</p>}
      {items.length === 0 ? <p className="rounded-lg border p-4 text-sm">{partialRows ? "No matches in the records loaded." : "No matching records found."}</p> : (
        <div className="min-w-0 divide-y rounded-xl border bg-card">
          {items.slice((page - 1) * RECORD_PAGE, page * RECORD_PAGE).map((item) => (
            <details key={item.key} className="min-w-0 px-3 py-1 sm:px-4">
              <summary className="min-h-11 cursor-pointer py-2 wrap-anywhere marker:text-muted-foreground">
                <span className="ml-1 font-medium">{item.title}</span>
                <span className="ml-2 block text-xs text-muted-foreground sm:inline">{item.records.map((r) => MEDIA_GROUP_LABELS[r.group]).filter((v, i, a) => a.indexOf(v) === i).join(" · ")}</span>
              </summary>
              <div className="mt-2 min-w-0 space-y-3 pb-2">
                {item.preview && item.kind === "image" && (
                  // Only the exact public bucket URL for the scoped record is previewed.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.preview} alt={item.title} loading="lazy" referrerPolicy="no-referrer" className="block max-h-56 w-full max-w-full rounded-md object-contain" />
                )}
                {item.preview && item.kind === "video" && <video src={item.preview} aria-label={item.title} controls muted playsInline preload="none" className="block max-h-56 w-full max-w-full rounded-md" />}
                {!item.preview && <p className="text-sm text-muted-foreground">No stored image or video preview for this entry.</p>}
                <ul className="space-y-2">
                  {item.records.map((r) => (
                    <li key={`${r.group}:${r.id}`} className="min-w-0 text-sm wrap-anywhere">
                      <span className="font-medium">{r.title}</span>
                      <span className="text-muted-foreground"> · {r.state}{r.uses.length > 0 ? ` · ${r.uses.join(" · ")}` : ""}</span>
                      {(r.group !== "uploads" || context.menus.includes("server")) && <Link href={destinations[r.group]} className="inline-flex min-h-11 max-w-full items-center text-primary underline-offset-4 hover:underline sm:ml-2">Open {MEDIA_GROUP_LABELS[r.group].toLowerCase()} controls</Link>}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          ))}
        </div>
      )}
      {maxPage > 1 && <nav className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" aria-label="Media result pages">
        {page > 1 && <Link href={nav(page - 1)} className="inline-flex min-h-11 items-center">Previous page</Link>}
        <span>Page {page} of {maxPage}</span>
        {page < maxPage && <Link href={nav(page + 1)} className="inline-flex min-h-11 items-center">Next page</Link>}
      </nav>}
    </main>
  );
}
