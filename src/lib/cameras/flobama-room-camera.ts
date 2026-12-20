import type { StaffCameraSource } from "@/lib/cameras/types";
import { FLOBAMA_ROOM_VIEW_PILOT_VENUE } from "@/lib/cameras/room-view-session";

// The verified Room Cam 1 source record in FloBama. Use the stable record ID,
// not a mutable alias or discovery order; do not fall back to a different feed.
export const FLOBAMA_ROOM_ONE_ID = "3196a0c6-a409-41c4-84c9-aecaad63776a";
type CameraIdentity=Pick<StaffCameraSource,"id"|"protocol"|"isSimulated"|"isProgramOutput">;

export function isFloBamaSingleRoomView(venueId: string) {
  return venueId === FLOBAMA_ROOM_VIEW_PILOT_VENUE;
}

export function visibleRoomCameras<T extends CameraIdentity>(cameras:readonly T[],venueId:string):T[] {
  if(!isFloBamaSingleRoomView(venueId)) return [...cameras];
  return cameras.filter(camera=>camera.id===FLOBAMA_ROOM_ONE_ID && camera.protocol==="ndi_ptz" &&
    !camera.isSimulated && !camera.isProgramOutput).slice(0,1);
}
