"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function useRoomTileFullscreen() {
  const surface = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const fallback = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [awake, setAwake] = useState(true);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const idle = useRef<number | null>(null);

  const reveal = useCallback(() => {
    setAwake(true);
    if (idle.current !== null) window.clearTimeout(idle.current);
    idle.current = window.setTimeout(() => setAwake(false), 2600);
  }, []);

  const exit = useCallback(() => {
    fallback.current = false;
    if (document.fullscreenElement === surface.current) {
      void document.exitFullscreen().catch(() => {});
    } else {
      setExpanded(false);
      requestAnimationFrame(() => toggle.current?.focus());
    }
  }, []);

  const enter = useCallback(async () => {
    const target = surface.current;
    if (!target || document.fullscreenElement) return;
    setHidden(false);
    reveal();
    if (target.requestFullscreen) {
      try { await target.requestFullscreen(); return; }
      catch { /* Safari and embedded apps can use the in-page view. */ }
    }
    if (target !== surface.current || !target.isConnected) return;
    fallback.current = true;
    setExpanded(true);
  }, [reveal]);

  useEffect(() => {
    const changed = () => {
      const active = document.fullscreenElement === surface.current;
      if (active) reveal();
      setExpanded(active || fallback.current);
      if (!active && !fallback.current) requestAnimationFrame(() => toggle.current?.focus());
    };
    const escape = (event: KeyboardEvent) => {
      if (!fallback.current || !surface.current) return;
      if (event.key === "Escape") { event.preventDefault(); exit(); return; }
      if (event.key !== "Tab") return;
      const focusable = [...surface.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), [tabindex="0"]'
      )].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
      const first = focusable[0], last = focusable.at(-1);
      if (!first || !last) return;
      if (!surface.current.contains(document.activeElement) ||
          (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("fullscreenchange", changed);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      window.removeEventListener("keydown", escape);
      if (idle.current !== null) window.clearTimeout(idle.current);
    };
  }, [exit, reveal]);

  useEffect(() => { if (expanded) dismiss.current?.focus({ preventScroll: true }); }, [expanded]);

  const toggleControls = (visible: boolean) => {
    setHidden(visible);
    if (!visible) reveal();
  };
  return {
    surface, toggle, dismiss, enter, exit, expanded, hidden, toggleControls, reveal,
    show: !expanded || (!hidden && (awake || hovering || focused)),
    setHovering, setFocused,
  };
}
