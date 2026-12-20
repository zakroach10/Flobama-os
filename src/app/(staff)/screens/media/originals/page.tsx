import Link from "next/link";
import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import { MediaOriginals } from "@/components/screens/media-originals";

export const dynamic="force-dynamic";
export default async function MediaOriginalsPage(){
  const c=await getStaffContext();
  if(c.status!=="ok")redirect("/login?next=/screens/media/originals");
  if(c.role!=="admin" || !c.menus.includes("screens") || isWallOpsAccount({
    email:c.email,userId:c.userId,wallOpsUserId:c.venue.wall_ops_user_id,
  }))redirect("/screens/media");
  return <main className="mx-auto w-full min-w-0 max-w-3xl space-y-4 pb-4">
    <Link href="/screens/media" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">Back to Media Library</Link>
    <h1 className="text-2xl font-semibold">Private originals</h1>
    <p className="text-sm text-muted-foreground">Upload, preview, and permanently delete private files. These files aren’t published to your wall. Existing Wall Scenes and other published media are not changed here.</p>
    <MediaOriginals />
  </main>;
}
