export const MANAGED_MEDIA_LIMIT = 4 * 1024 * 1024;
export function originalFileKind(bytes: Uint8Array) {
  const at = (offset: number, text: string) =>
    bytes.length >= offset + text.length && Array.from(text).every((c,i)=>bytes[offset+i]===c.charCodeAt(0));
  if (bytes.length >= 24 && bytes[0]===137 && at(1,"PNG\r\n\x1a\n") && at(12,"IHDR"))
    return {ext:"png",mime:"image/png"};
  if (bytes.length >= 4 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255 &&
      bytes.at(-2)===255 && bytes.at(-1)===217)
    return {ext:"jpg",mime:"image/jpeg"};
  if (bytes.length >= 20 && at(0,"RIFF") && at(8,"WEBP") && ["VP8 ","VP8L","VP8X"].some(k=>at(12,k)))
    return {ext:"webp",mime:"image/webp"};
  if (bytes.length >= 24 && at(4,"ftyp") && ["isom","iso2","mp41","mp42","avc1","M4V "].some(k=>at(8,k)))
    return {ext:"mp4",mime:"video/mp4"};
  return null;
}
