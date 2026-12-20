import Link from "next/link";
import { RoomTouchPreferences } from "@/components/cameras/room-touch-preferences";
import { CamerasWorkspace } from "@/components/cameras/cameras-workspace";
import type { StaffContext } from "@/lib/auth/staff";
import { canConfigureCameraConnector } from "@/lib/auth/permissions";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import { visibleRoomCameras } from "@/lib/cameras/flobama-room-camera";
import { getPublicAppUrl } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { listCameraDevices, listCameraInventory, listCameraSources } from "@/lib/queries/cameras";
import { ErrorState } from "@/components/states";

type Staff = Extract<StaffContext,{status:"ok"}>;
export function canOpenCameraSettings(context: Staff) {
  return context.menus.includes("settings") && canConfigureCameraConnector(context.role) &&
    !isWallOpsAccount({userId:context.userId,email:context.email,wallOpsUserId:context.venue.wall_ops_user_id});
}

export async function CameraSettingsSection({context}:{context:Staff}) {
  if (!canOpenCameraSettings(context)) return null;
  const client=await createServerSupabaseClient();
  if(!client)return <ErrorState title="Camera settings unavailable" description="Refresh to reconnect." />;
  const [devices,cameras,inventory]=await Promise.all([
    listCameraDevices(client,context.venue.id),listCameraSources(client,context.venue.id),
    listCameraInventory(client,context.venue.id),
  ]);
  if ([devices,cameras,inventory].some(result=>result.error || result.missingTable))
    return <ErrorState title="Could not load camera settings" description="Refresh to try again." />;
  const first = visibleRoomCameras(cameras.cameras, context.venue.id)[0];
  const ordered = first ? [first,...cameras.cameras.filter(camera=>camera.id!==first.id)] : cameras.cameras;
  return <>
    {context.menus.includes("cameras") ? <Link href="/cameras" className="inline-flex text-sm font-medium text-primary hover:underline">Open Room Cam</Link> : null}
    {context.menus.includes("cameras") && <RoomTouchPreferences />}
    <CamerasWorkspace setupOnly cameras={ordered} devices={devices.devices} inventory={inventory.inventory}
      leases={[]} currentUserId={context.userId} canConfigure canOperate apiBase={getPublicAppUrl()} />
  </>;
}
