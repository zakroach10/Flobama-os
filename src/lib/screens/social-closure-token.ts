import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getCronSecret, getServiceRoleKey } from "@/lib/env";
import { parseSocialClosureSpec, type SocialClosureSpec } from "@/lib/screens/social-closures";

const secret = () => process.env.SOCIAL_GRAPHIC_SIGNING_SECRET?.trim() || getCronSecret() || getServiceRoleKey();
const DOMAIN = "flobama.graphic-closures.v1:";
const signature = (body: string, key: string) =>
  createHmac("sha256", key).update(DOMAIN).update(body).digest("base64url");

export function issueSocialClosureToken(spec: SocialClosureSpec, key = secret()) {
  if (!key) return null;
  const clean = parseSocialClosureSpec(spec);
  if (!clean) return null;
  const body = Buffer.from(JSON.stringify(clean), "utf8").toString("base64url");
  return `${body}.${signature(body, key)}`;
}

export function readSocialClosureToken(token: unknown, key = secret()) {
  if (!key || typeof token !== "string" || token.length > 3_100) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  const [body, mac] = parts;
  const left = Buffer.from(mac);
  const right = Buffer.from(signature(body, key));
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    return parseSocialClosureSpec(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    return null;
  }
}
