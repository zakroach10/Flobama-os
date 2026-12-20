import { expect, it, vi } from "vitest";
import { purgeManagedMedia, type MediaPurgeRepository } from "@/lib/screens/media-purge";

const input = { venueId:"v", actorId:"admin", assetId:"a", confirmation:"DELETE" };
const key = "media-library/v/a/original.png";
function fixture(versioning: "disabled" | "enabled" | "unknown" = "disabled") {
  const repo = {
    claim: vi.fn<MediaPurgeRepository["claim"]>().mockResolvedValue({status:"claimed",claimId:"claim",bucket:"managed-wall-media",key,versioning}),
    settle: vi.fn(async()=>{}),
  };
  const storage = { remove:vi.fn(async()=>{}),exists:vi.fn(async()=>false) };
  return { repo, storage };
}
it("requires typed confirmation and an exclusive, authorized deletion claim", async()=>{
  const {repo,storage}=fixture();
  expect(await purgeManagedMedia({...input,confirmation:""},repo,storage)).toEqual({status:"confirmation_required"});
  expect(repo.claim).not.toHaveBeenCalled();
  for(const status of ["denied","in_use","busy"] as const){
    repo.claim.mockResolvedValueOnce({status});
    expect(await purgeManagedMedia(input,repo,storage)).toEqual({status});
  }
  expect(storage.remove).not.toHaveBeenCalled();
});
it("deletes one exact key and requires absence before finalizing",async()=>{
  const {repo,storage}=fixture();
  expect(await purgeManagedMedia(input,repo,storage)).toEqual({status:"deleted"});
  expect(storage.remove).toHaveBeenCalledExactlyOnceWith("managed-wall-media",key);
  expect(storage.exists).toHaveBeenCalledExactlyOnceWith("managed-wall-media",key);
  expect(repo.settle).toHaveBeenCalledExactlyOnceWith("claim","gone");
});
it("refuses unknown bucket versioning and releases no writable key",async()=>{
  const {repo,storage}=fixture("unknown");
  expect(await purgeManagedMedia(input,repo,storage)).toEqual({status:"unsupported"});
  expect(storage.remove).not.toHaveBeenCalled();
  expect(repo.settle).toHaveBeenCalledWith("claim","not_verified");
});
it("fails closed for alternate and traversal paths",async()=>{
  const {repo,storage}=fixture();
  for(const bad of ["media-library/other/a/original.png","media-library/v/a/../bad.png","media-library/v/a/%2E%2E/bad"]){
    repo.claim.mockResolvedValueOnce({status:"claimed",claimId:"claim",bucket:"managed-wall-media",key:bad,versioning:"disabled"});
    expect(await purgeManagedMedia(input,repo,storage)).toEqual({status:"unsupported"});
  }
  expect(storage.remove).not.toHaveBeenCalled();
});
it("retains a failed or unverified claim for recovery",async()=>{
  const {repo,storage}=fixture();
  storage.exists.mockResolvedValueOnce(true);
  expect(await purgeManagedMedia(input,repo,storage)).toEqual({status:"needs_review"});
  expect(repo.settle).toHaveBeenLastCalledWith("claim","not_verified");
  storage.remove.mockRejectedValueOnce(Error("network"));
  expect(await purgeManagedMedia(input,repo,storage)).toEqual({status:"needs_review"});
  expect(repo.settle).toHaveBeenLastCalledWith("claim","not_verified");
  repo.settle.mockRejectedValueOnce(Error("db offline"));
  expect(await purgeManagedMedia(input,repo,storage)).toEqual({status:"needs_review"});
});
