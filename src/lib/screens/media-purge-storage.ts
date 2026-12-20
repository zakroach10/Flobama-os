import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { MediaPurgeStorage } from "@/lib/screens/media-purge";

// Internal adapter only. No action or route calls it yet.
const BUCKET = "managed-wall-media";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const objectKey = new RegExp(`^media-library/${uuid}/${uuid}/original\\.(png|jpg|webp|mp4)$(?![\\s\\S])`);
type Storage = Pick<SupabaseClient<Database>["storage"],"from"|"getBucket">;

export function createManagedMediaPurgeStorage(storage: Storage): MediaPurgeStorage {
  async function verify(bucket: string, key: string) {
    if (bucket !== BUCKET || !objectKey.test(key)) throw new Error("Unsupported managed object");
    const {data,error}=await storage.getBucket(bucket);
    if (error || !data || data.id !== bucket || data.public !== false || data.versioning_status !== "DISABLED") {
      throw new Error("Could not verify a private unversioned bucket");
    }
    return storage.from(bucket);
  }

  return {
    async remove(bucket, key) {
      const client=await verify(bucket,key);
      const {error}=await client.remove([key]);
      if(error)throw error;
    },
    async exists(bucket, key) {
      const client=await verify(bucket,key);
      const {data,error}=await client.info(key);
      if (!error && data) return true;
      if (error && "status" in error && error.status === 404 &&
          "code" in error && error.code === "NoSuchKey") return false;
      throw new Error("Could not verify exact object metadata");
    },
  };
}
