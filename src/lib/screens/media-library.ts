export const MEDIA_GROUPS = ["wall", "vertical", "specials", "uploads"] as const;
export type MediaGroup = (typeof MEDIA_GROUPS)[number];
export const MEDIA_GROUP_LABELS: Record<MediaGroup, string> = {
  wall: "Wall scene", vertical: "Vertical media", specials: "Menu special", uploads: "Server Station upload",
};

export type LibraryRecord = {
  id: string;
  title: string;
  group: MediaGroup;
  kind: string | null;
  path: string | null;
  url: string | null;
  createdAt: string;
  state: string;
  uses: string[];
};

export function groupLibraryRecords(rows: readonly LibraryRecord[], publicUrl: (path: string) => string) {
  const grouped = new Map<string, { key: string; title: string; kind: string | null; preview: string | null; records: LibraryRecord[] }>();
  for (const row of rows) {
    // Treat only a matching bucket URL and exact key as proof of a shared file.
    // Never embed external URLs or look at private buckets from this screen.
    const owned = Boolean(row.path && row.url && row.url === publicUrl(row.path));
    const key = owned ? `file:${row.path}` : `${row.group}:${row.id}`;
    const item = grouped.get(key) ?? {
      key, title: row.title, kind: row.kind,
      preview: owned && (row.kind === "image" || row.kind === "video") ? row.url : null,
      records: [],
    };
    item.records.push(row);
    grouped.set(key, item);
  }
  return [...grouped.values()];
}
