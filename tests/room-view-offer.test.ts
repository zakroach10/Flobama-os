import { describe, expect, it } from "vitest";
import { validRoomViewOffer } from "@/lib/cameras/room-view-offer";

describe("Room Cam SDP",()=>{
  const video = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\na=candidate:1 1 UDP 42 192.0.2.1 25000 typ host\r\n";
  const audio = "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=recvonly\r\n";
  it("keeps legacy video and allows one bundled audio receiver",()=>{
    expect(validRoomViewOffer(video)).toBe(true);
    expect(validRoomViewOffer(video+audio)).toBe(true);
  });
  it("allows exactly one optional PTZ data section, with or without sound",()=>{
    const data="m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=sctp-port:5000\r\n";
    expect(validRoomViewOffer(video+data)).toBe(true);
    expect(validRoomViewOffer(video+audio+data)).toBe(true);
    expect(validRoomViewOffer(video+data+data)).toBe(false);
    expect(validRoomViewOffer(video+data+audio)).toBe(false);
    expect(validRoomViewOffer(video+data.replace("5000","9000"))).toBe(false);
  });
  it("rejects sending, extra tracks and offers without video candidates",()=>{
    expect(validRoomViewOffer(video+audio.replace("recvonly","sendrecv"))).toBe(false);
    expect(validRoomViewOffer(video+audio+audio)).toBe(false);
    expect(validRoomViewOffer(video.replace(/^a=candidate:[^\r]+\r\n/m,"")+audio)).toBe(false);
  });
});
