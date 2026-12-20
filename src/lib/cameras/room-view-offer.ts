/** Limit viewer offers to a single video receiver and optional audio receiver.
 * Media directions are never inferred from session defaults. */
export function validRoomViewOffer(sdp: string) {
  if (new TextEncoder().encode(sdp).byteLength > 48_000 || !sdp.startsWith("v=0")) return false;
  const media = sdp.split(/\r?\nm=/).slice(1);
  if (!media.length || media.length > 2 || !/^video \d+ UDP\/TLS\/RTP\/SAVPF /.test(media[0])) return false;
  if (media.length === 2 && !/^audio \d+ UDP\/TLS\/RTP\/SAVPF /.test(media[1])) return false;
  return /^a=candidate:/m.test(media[0]) &&
    media.every(section => /^a=recvonly[\t ]*\r?$/m.test(section) && !/^a=(sendonly|sendrecv|inactive)[\t ]*\r?$/m.test(section));
}
