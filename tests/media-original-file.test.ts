import {expect,it} from "vitest";
import {originalFileKind} from "@/lib/screens/media-original-file";
const data=(s:string)=>Uint8Array.from(s,c=>c.charCodeAt(0));
it("recognizes supported formats from bytes instead of supplied MIME or filename",()=>{
  expect(originalFileKind(data("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"+"\x00".repeat(12)))?.ext).toBe("png");
  expect(originalFileKind(data("\xff\xd8\xff\x00\xff\xd9"))?.ext).toBe("jpg");
  expect(originalFileKind(data("RIFF\x00\x00\x00\x00WEBPVP8 \x00\x00\x00\x00"))?.ext).toBe("webp");
  expect(originalFileKind(data("\x00\x00\x00\x18ftypisom"+"\x00".repeat(12)))?.ext).toBe("mp4");
});
it("rejects other formats and truncated signatures",()=>{
  expect(originalFileKind(data("<html>pretending to be a photo</html>"))).toBeNull();
  expect(originalFileKind(data("\x89PNG\r\n\x1a\n"))).toBeNull();
  expect(originalFileKind(data("ftypisom"))).toBeNull();
});
