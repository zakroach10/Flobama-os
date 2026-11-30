import { describe, expect, it } from "vitest";
import {
  classifyStremioStream,
  disconnectStremioAccount,
  maskEmail,
  openSecret,
  readAuthKey,
  sealSecret,
  stremioAccountRecord,
  stremioAddonCollectionBody,
  stremioLoginBody,
  stremioLogoutBody,
} from "@/lib/live-tv/stremio";

const SECRET = "stremio-seal-secret";

describe("Stremio account key storage", () => {
  it("matches the stremio-core login and addon collection request bodies", () => {
    expect(stremioLoginBody("user_email", "user_password")).toBe(
      '{"type":"Auth","type":"Login","email":"user_email","password":"user_password","facebook":false}',
    );
    expect(stremioAddonCollectionBody("auth_key")).toBe(
      '{"type":"AddonCollectionGet","authKey":"auth_key","update":true}',
    );
    expect(stremioLogoutBody("auth_key")).toBe('{"type":"Logout","authKey":"auth_key"}');
  });

  it("stores a sealed auth key, not the password, and disconnect clears it", () => {
    const password = "user_password";
    const authKey = "auth_key_value_123";
    const record = stremioAccountRecord("zak@example.com", authKey, SECRET);
    expect(record.emailHint).toBe(maskEmail("zak@example.com"));
    expect(record.emailHint).toBe("z***@example.com");
    expect(record.authKeySealed).not.toContain(authKey);
    expect(record.authKeySealed).not.toContain(password);
    expect(JSON.stringify(record)).not.toContain(password);
    expect(openSecret(record.authKeySealed, SECRET)).toBe(authKey);
    expect(openSecret(record.authKeySealed, "other-secret")).toBeNull();
    expect(disconnectStremioAccount()).toBeNull();
    expect(readAuthKey({ result: { key: authKey, user: { email: "zak@example.com" } } })).toEqual({
      authKey,
      email: "zak@example.com",
    });
  });
});

describe("Stremio stream filtering", () => {
  it("keeps direct HTTPS HLS and MP4 and skips torrent, external, header, and DRM-style streams", () => {
    expect(classifyStremioStream({ url: "https://cdn.example/live/index.m3u8", name: "HLS" })).toMatchObject({
      playable: true,
      kind: "hls",
    });
    expect(classifyStremioStream({ url: "https://cdn.example/movie.mp4", title: "File" })).toMatchObject({
      playable: true,
      kind: "file",
    });
    expect(classifyStremioStream({ infoHash: "abc", name: "Torrent" })).toMatchObject({
      playable: false,
      reason: expect.stringContaining("local server"),
    });
    expect(classifyStremioStream({ url: "https://cdn.example/a.mp4", infoHash: "abc" }).playable).toBe(false);
    expect(classifyStremioStream({ externalUrl: "https://watch.example/title" }).reason).toMatch(/outside the player/i);
    expect(
      classifyStremioStream({
        url: "https://cdn.example/a.mp4",
        behaviorHints: { proxyHeaders: { request: { Authorization: "secret" } } },
      }).reason,
    ).toMatch(/custom headers/i);
    expect(
      classifyStremioStream({ url: "https://cdn.example/a.m3u8", behaviorHints: { notWebReady: true } }).reason,
    ).toMatch(/not web-ready/i);
    expect(classifyStremioStream({ url: "http://cdn.example/a.mp4" }).playable).toBe(false);
    expect(classifyStremioStream({ ytId: "dQw4w9WgXcQ" })).toMatchObject({ playable: true, kind: "youtube" });
    const playable = classifyStremioStream({ url: "https://cdn.example/a.mp4", name: "Direct" });
    expect(playable.fingerprint).toHaveLength(16);
    expect(playable.reason).toBeNull();
  });
});
