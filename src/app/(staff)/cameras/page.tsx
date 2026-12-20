import Link from "next/link";
import { redirect } from "next/navigation";
import { getStaffContext } from "@/lib/auth/staff";
import { isWallOpsAccount } from "@/lib/auth/wall-ops";
import { isFloBamaSingleRoomView, visibleRoomCameras } from "@/lib/cameras/flobama-room-camera";
import { canConfigureCameraConnector, canOperateCameras } from "@/lib/auth/permissions";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { CAMERA_CONNECTOR_SQL, CAMERA_INVENTORY_SQL } from "@/lib/constants";
import { isRoomTakeoverOwner } from "@/lib/cameras/room-view-takeover";
import { roomViewHostEnabled } from "@/lib/cameras/room-view-session";
import { getPublicAppUrl } from "@/lib/env";
import {
  listActiveCameraLeases,
  listCameraDevices,
  listCameraInventory,
  listCameraSources,
} from "@/lib/queries/cameras";
import { CamerasWorkspace } from "@/components/cameras/cameras-workspace";
import { ErrorState } from "@/components/states";

export const dynamic = "force-dynamic";

export default async function CamerasPage({searchParams}: {searchParams: Promise<{setup?:string|string[]}>}) {
  const context = await getStaffContext();
  if (context.status !== "ok") redirect("/login?next=/cameras");

  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login?next=/cameras");

  const singleRoom=isFloBamaSingleRoomView(context.venue.id);
  const canConfigure=canConfigureCameraConnector(context.role) &&
    !isWallOpsAccount({userId:context.userId,email:context.email,wallOpsUserId:context.venue.wall_ops_user_id});
  const showAll=singleRoom && canConfigure && (await searchParams).setup==="1";
  const setupAvailable=!singleRoom || canConfigure;

  const [devicesRes, camerasRes, inventoryRes, leasesRes] = await Promise.all([
    listCameraDevices(supabase, context.venue.id),
    listCameraSources(supabase, context.venue.id),
    setupAvailable ? listCameraInventory(supabase, context.venue.id) : Promise.resolve({inventory:[],missingTable:false,error:null}),
    listActiveCameraLeases(supabase, context.venue.id),
  ]);

  if (devicesRes.missingTable || camerasRes.missingTable || leasesRes.missingTable) {
    return (
      <ErrorState
        title="Could not load cameras"
        description={`Apply ${CAMERA_CONNECTOR_SQL} in the Supabase SQL editor, then reload Cameras.`}
      />
    );
  }
  if (inventoryRes.missingTable) {
    return (
      <ErrorState
        title="Camera setup needs a database update"
        description={`Apply ${CAMERA_INVENTORY_SQL} in the Supabase SQL editor, then reload Cameras.`}
      />
    );
  }
  if (devicesRes.error) return <ErrorState title="Could not load Mac connector" description={devicesRes.error} />;
  if (camerasRes.error) return <ErrorState title="Could not load cameras" description={camerasRes.error} />;
  if (inventoryRes.error) return <ErrorState title="Could not load camera setup" description={inventoryRes.error} />;
  if (leasesRes.error) return <ErrorState title="Could not load control leases" description={leasesRes.error} />;

  const shownCameras=showAll ? camerasRes.cameras : visibleRoomCameras(camerasRes.cameras, context.venue.id);
  const shownIds=new Set(shownCameras.map(camera=>camera.id));
  return (
    <>
    {showAll && <p className="mb-3 rounded-lg border p-3 text-sm">Camera setup: all discovered sources. <Link className="ml-2 text-primary underline" href="/cameras">Back to Room Cam 1</Link></p>}
    <CamerasWorkspace
      devices={setupAvailable ? devicesRes.devices : devicesRes.devices.map(device=>({...device,discoveredNdi:[]}))}
      cameras={shownCameras}
      inventory={inventoryRes.inventory}
      leases={leasesRes.leases.filter(lease=>shownIds.has(lease.cameraId))}
      currentUserId={context.userId}
      canOperate={canOperateCameras(context.role)}
      canTakeOver={canConfigureCameraConnector(context.role) && isRoomTakeoverOwner(context.userId)}
      canConfigure={canConfigure}
      showSetup={setupAvailable}
      singleRoom={singleRoom && !showAll}
      allSourcesHref={singleRoom && canConfigure && !showAll ? "/cameras?setup=1" : undefined}
      allowLiveRoom={roomViewHostEnabled(process.env.FLOBAMA_LAN_ROOM_VIEW, process.env.VERCEL_ENV, context.venue.id) && canConfigureCameraConnector(context.role)}
      apiBase={getPublicAppUrl() ?? ""}
    />
    </>
  );
}
