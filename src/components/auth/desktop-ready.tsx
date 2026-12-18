"use client";
import { useEffect } from "react";
/** Only a refresh hint. No actor, roles, cookies or local credentials cross the bridge. */
export function DesktopReady() {
  useEffect(() => {
    const native = window as Window & { webkit?: { messageHandlers?: { desktopReady?: { postMessage(value: string): void } } } };
    native.webkit?.messageHandlers?.desktopReady?.postMessage("ready");
  }, []);
  return null;
}
