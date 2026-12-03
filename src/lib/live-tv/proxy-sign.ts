import { createHmac, timingSafeEqual } from "node:crypto";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { encodeProxyTarget, liveTvProxyPath } from "@/lib/live-tv/proxy-path";

const TTL_MS = 10 * 60 * 1000;

export function proxySigningSecret() {
  return getCronSecret() || getServiceRoleKey() || "";
}

export function signProxyTarget(url: string, exp: number, secret = proxySigningSecret()) {
  return createHmac("sha256", secret).update(`${exp}.${url}`).digest("base64url");
}

export function verifyProxyTarget(url: string, exp: number, sig: string, now = Date.now(), secret = proxySigningSecret()) {
  if (!secret || !sig || !Number.isFinite(exp) || exp < now || exp > now + TTL_MS + 1000) return false;
  const expected = signProxyTarget(url, exp, secret);
  const left = Buffer.from(expected);
  const right = Buffer.from(sig);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A rewritten playlist or segment URL. The signature is the allowlist. */
export function signedProxyPath(token: string, targetUrl: string, channelId: string | null, now = Date.now()) {
  const exp = now + TTL_MS;
  const params = new URLSearchParams({
    u: encodeProxyTarget(targetUrl),
    exp: String(exp),
    sig: signProxyTarget(targetUrl, exp),
  });
  if (channelId) params.set("channel", channelId);
  return `/api/public/v1/live-tv/proxy/${encodeURIComponent(token)}?${params.toString()}`;
}

export function unsignedProxyPath(token: string, targetUrl: string, channelId: string | null) {
  return liveTvProxyPath(token, targetUrl, channelId);
}
