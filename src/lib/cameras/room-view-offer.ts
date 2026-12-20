/** One receive-only video track, optional receive-only audio, optional PTZ data. */
export const ROOM_DIRECT_PTZ_MARKER = "Room direct PTZ v1";
const isControlSection = (s: string) =>
  /^application \d+ UDP\/DTLS\/SCTP webrtc-datachannel[\t ]*(?:\r?\n|$)/.test(s) &&
  /^a=sctp-port:5000\r?$/m.test(s);
export function roomOfferIncludesDirectPtz(sdp: string) {
  return sdp.split(/\r?\nm=/).slice(1).some(isControlSection);
}
export function validRoomViewOffer(sdp: string) {
  if (new TextEncoder().encode(sdp).byteLength > 48_000 || !sdp.startsWith("v=0")) return false;
  const sections = sdp.split(/\r?\nm=/).slice(1);
  if (!sections.length || sections.length > 3) return false;
  const video = sections.shift()!;
  if (!/^video \d+ UDP\/TLS\/RTP\/SAVPF /.test(video) || !/^a=candidate:/m.test(video)) return false;
  const audio = sections[0]?.startsWith("audio ") ? sections.shift() : undefined;
  if (audio && !/^audio \d+ UDP\/TLS\/RTP\/SAVPF /.test(audio)) return false;
  if (sections.length && (sections.length !== 1 || !isControlSection(sections[0]))) return false;
  return [video, ...(audio ? [audio] : [])].every(section =>
    /^a=recvonly[\t ]*\r?$/m.test(section) && !/^a=(sendonly|sendrecv|inactive)[\t ]*\r?$/m.test(section));
}
