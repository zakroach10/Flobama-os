const SECRET_QUERY = /token|key|password|passwd|secret|auth|user/i;

/** Hide credentials and path tokens. Safe to show in the admin UI after a link is saved. */
export function maskSecretUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.username) parsed.username = "hidden";
    parsed.password = "";
    const parts = parsed.pathname.split("/");
    const tokenAt = parts.findIndex((part) => part === "u");
    if (tokenAt >= 0 && parts[tokenAt + 1]) parts[tokenAt + 1] = "hidden";
    for (let index = 0; index < parts.length; index += 1) {
      if (index === tokenAt + 1) continue;
      const part = parts[index] ?? "";
      if (part.length >= 20 && /^[A-Za-z0-9_-]+$/.test(part)) parts[index] = "hidden";
    }
    parsed.pathname = parts.join("/");
    for (const key of [...parsed.searchParams.keys()]) {
      const value = parsed.searchParams.get(key) ?? "";
      if (SECRET_QUERY.test(key) || value.length >= 16) parsed.searchParams.set(key, "hidden");
    }
    return parsed.toString();
  } catch {
    return "Saved link";
  }
}

export function sanitizeErrorMessage(error: unknown, fallback = "Request failed."): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : fallback;
  const cleaned = raw.replace(/https?:\/\/\S+/gi, "[link]").replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 240);
}

export function hostnameLabel(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "Playlist";
  }
}
