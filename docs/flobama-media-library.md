# FloBama media management
The initial admin-only inventory reads venue-scoped Wall Scenes (including artist media), vertical media, menu specials, and Server Station uploads. It groups exact shared public storage paths and shows known active wall, override, artist, staff, and playlist references. It does not inspect private camera media, recordings or customer files. It never interprets an incomplete list as proof that a file is unused.

## Before permanent deletion ships
The existing scene Delete action is not suitable as a permanent media operation. Database changes can cascade to playlists or affect playback, and the storage path may belong to several records.

- Separate “remove from schedule”, “remove scene record” and “permanently delete the original file”. A single source may be used by multiple kinds of records.
- Maintain a venue-owned immutable asset key and make writers register references. Protect active runtime, main and previous override scenes, playlist and preload items, artist scheduling, server approval, upload sessions and public URL/thumbnail references. Don’t offer bulk or force delete.
- Require admin plus the Screens menu, show a per-file impact summary and require explicit confirmation. Claim a deletion in a transaction that blocks new references. Fail closed if any required reference check fails. Keep the item marked pending or failed for recovery if storage removal fails. Audit requester, date, and verified outcome.
- Use the authorized Storage API for exact file removal after claim; verify absence before finalizing. Review bucket versioning before calling removal permanent. Runner caches and copies already downloaded elsewhere are a separate retention problem.

Reference: [Supabase Storage object deletion](https://supabase.com/docs/guides/storage/management/delete-objects).

The unconnected orchestration in `media-purge.ts` is tested with fake adapters. It is not a delete endpoint. It accepts one verified immutable managed key, rejects unsupported paths or bucket versioning, and recognizes success only after the authorized storage absence check and persistent audit finalization. The next integration requirement is the transactional backend claim and enforcement by all writers of those managed assets. Legacy objects remain view-only in this library.

### Isolated transaction foundation
The companion [managed media schema draft](flobama-managed-media-foundation.sql) is not in the deployment migrations. A dedicated, separately verified unversioned private bucket would hold new immutable managed files only. Legacy files and current upload/attach endpoints are not enrolled. The future service adapter must verify actual bucket configuration, enforce the built-in protected account rules, reserve keys before upload, atomically attach the destination record using the registry, verify object absence through Storage API metadata, and never give browsers generic writes over these tables. The draft's same-asset lock protects new attachments from racing the deletion claim and retains an audit/tombstone even when storage is uncertain. This is not a permanent-delete button and allows no production deleting today.

### Private originals pilot
`LED Wall → Media Library → Manage private originals` is a separate admin-only, venue-scoped library. The booth login cannot call it. It keeps unpublished originals in a private bucket (4 MB per transfer; PNG/JPG/WebP/MP4) and verifies exact-object deletion before showing success. Uncertain outcomes lock the record for review. Use the Storage API, not SQL, for any object cleanup. Previously downloaded copies are not tracked or removed.

The managed migration provisions a new bucket and grants service-only registry operations; apply it only after isolated validation. It does not enroll, migrate, delete, or publish any legacy content. Existing Wall Scenes, vertical ads, specials, and Server Station assets remain protected pending a transactional reference inventory for their writers and readers.
