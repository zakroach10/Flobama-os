import type { StaffCameraDevice, StaffCameraSource } from "@/lib/cameras/types";
import { roomViewDeviceReady } from "@/lib/cameras/room-view-session";

type DashboardSource = Pick<
  StaffCameraSource,
  "id" | "title" | "deviceId" | "protocol" | "isProgramOutput" | "isSimulated" | "online"
> & { capabilities: Pick<StaffCameraSource["capabilities"], "roomView"> };
type DashboardDevice = Pick<StaffCameraDevice, "id" | "online" | "revokedAt" | "statusDetail">;

export type DashboardRoomSource = Pick<StaffCameraSource, "id" | "title">;

/** The dashboard only needs view labels and IDs, not private discovery metadata. */
export function dashboardRoomSources(
  cameras: readonly DashboardSource[],
  devices: readonly DashboardDevice[],
): DashboardRoomSource[] {
  const readyIds = new Set(devices.filter(roomViewDeviceReady).map((device) => device.id));
  return cameras
    .filter((camera) =>
      camera.online && camera.protocol === "ndi_ptz" && !camera.isProgramOutput &&
      !camera.isSimulated && camera.capabilities.roomView === true &&
      Boolean(camera.deviceId && readyIds.has(camera.deviceId)),
    )
    .map(({ id, title }) => ({ id, title }));
}
