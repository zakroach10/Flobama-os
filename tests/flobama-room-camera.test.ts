import {expect,it} from "vitest";
import {FLOBAMA_ROOM_ONE_ID,visibleRoomCameras} from "@/lib/cameras/flobama-room-camera";
import {FLOBAMA_ROOM_VIEW_PILOT_VENUE as venue} from "@/lib/cameras/room-view-session";
const other={id:"other",protocol:"ndi_ptz" as const,isSimulated:false,isProgramOutput:false,title:"Room Cam 1"};
const room={...other,id:FLOBAMA_ROOM_ONE_ID,title:"Renamed room",online:false};
it("pins Room 1 by identity, even offline or renamed",()=>{
  expect(visibleRoomCameras([other,room],venue)).toEqual([room]);
  expect(visibleRoomCameras([other],venue)).toEqual([]);
});
it("never substitutes an output or simulated feed; other venues are unchanged",()=>{
  expect(visibleRoomCameras([{...room,isProgramOutput:true},{...room,isSimulated:true}],venue)).toEqual([]);
  expect(visibleRoomCameras([other,room],"another venue")).toEqual([other,room]);
});
