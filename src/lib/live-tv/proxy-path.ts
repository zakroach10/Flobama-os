function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index] ?? 0);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function encodeProxyTarget(url: string): string {
  return bytesToBase64Url(new TextEncoder().encode(url));
}

export function decodeProxyTarget(value: string): string | null {
  if (!value || value.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
    const binary = atob(padded + pad);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const text = new TextDecoder().decode(bytes);
    return text.length > 0 && text.length <= 4000 ? text : null;
  } catch {
    return null;
  }
}

export function liveTvProxyPath(token: string, targetUrl: string, channelId?: string | null) {
  const params = new URLSearchParams({ u: encodeProxyTarget(targetUrl) });
  if (channelId) params.set("channel", channelId);
  return `/api/public/v1/live-tv/proxy/${encodeURIComponent(token)}?${params.toString()}`;
}

export function rewriteHlsPlaylist(body: string, playlistUrl: string, mapUrl: (absolute: string) => string): string {
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]*)"/gi, (full, uri: string) => {
          try {
            return `URI="${mapUrl(new URL(uri, playlistUrl).toString())}"`;
          } catch {
            return full;
          }
        });
      }
      try {
        return mapUrl(new URL(trimmed, playlistUrl).toString());
      } catch {
        return line;
      }
    })
    .join("\n");
}

export function proxyHostAllowed(targetHost: string, streamHost: string | null, allowlist: string[]): boolean {
  const host = targetHost.toLowerCase().replace(/\.$/, "");
  const stream = streamHost?.toLowerCase().replace(/\.$/, "") ?? null;
  if (allowlist.length === 0) return Boolean(stream) && host === stream;
  const allowed = new Set(allowlist.map((entry) => entry.toLowerCase().replace(/\.$/, "")));
  if (stream) allowed.add(stream);
  return allowed.has(host);
}
