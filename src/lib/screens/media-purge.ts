/**
 * Purge orchestration, not a server action. A production adapter must implement
 * the locked claim and immutable key guarantees described below. The library UI
 * intentionally does not call this until that adapter and every writer are ready.
 */
type Request = { venueId: string; actorId: string; assetId: string; confirmation: string };
type Claim =
  | { status: "claimed"; claimId: string; bucket: string; key: string; versioning: "disabled" | "enabled" | "unknown" }
  | { status: "denied" | "in_use" | "busy" | "unsupported" | "already_deleted" };
type Result =
  | { status: "deleted" | "already_deleted" }
  | { status: "confirmation_required" | "denied" | "in_use" | "busy" | "unsupported" | "needs_review" };

export type MediaPurgeRepository = {
  /**
   * One transaction: reauthorize actor+venue, lock asset, check references
   * against all registered writers, write audit + claim. An unknown writer,
   * attachment or lookup failure must not return claimed. Freeze attachments,
   * uploads and all reuse of this key even if the caller disappears.
   */
  claim(request: Omit<Request,"confirmation">): Promise<Claim>;
  /** Record outcome and retain tombstone. A failed attempt still freezes key reuse. */
  settle(claimId: string, outcome: "gone" | "not_verified"): Promise<void>;
};
export type MediaPurgeStorage = {
  /** Delete only one exact protected object key, via the Storage API. */
  remove(bucket: string, key: string): Promise<void>;
  /** An authorized metadata response, not a cached public URL. Unknown/denied must throw. */
  exists(bucket: string, key: string): Promise<boolean>;
};

export async function purgeManagedMedia(
  { confirmation, ...request }: Request,
  repository: MediaPurgeRepository,
  storage: MediaPurgeStorage,
): Promise<Result> {
  if (confirmation !== "DELETE") return {status:"confirmation_required"};
  let claim: Claim;
  try { claim = await repository.claim(request); }
  catch { return {status:"needs_review"}; }
  if (claim.status !== "claimed") return {status:claim.status};

  let verifiedGone = false;
  try {
    // Never call versioned logical deletion permanent. The registry only
    // covers immutable managed files, not scene records or arbitrary paths.
    const exactKeys = ["png","jpg","webp","mp4"].map((ext) =>
      `media-library/${request.venueId}/${request.assetId}/original.${ext}`);
    if (claim.bucket !== "managed-wall-media" || claim.versioning !== "disabled" ||
        !/^[A-Za-z0-9-]+$/.test(request.venueId) || !/^[A-Za-z0-9-]+$/.test(request.assetId) ||
        !exactKeys.includes(claim.key)) return {status:"unsupported"};
    await storage.remove(claim.bucket, claim.key);
    verifiedGone = !(await storage.exists(claim.bucket, claim.key));
  } catch {
    // A failed response may still have deleted the object. Don't unfreeze the
    // key or report success; only a recovery job can reconcile the claim.
  } finally {
    try { await repository.settle(claim.claimId, verifiedGone ? "gone" : "not_verified"); }
    catch { verifiedGone = false; }
  }
  return {status:verifiedGone ? "deleted" : "needs_review"};
}
