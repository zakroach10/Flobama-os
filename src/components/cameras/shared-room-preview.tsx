"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import type { DirectPtzSend } from "@/lib/cameras/room-direct-ptz";
import { LiveRoomPreview } from "@/components/cameras/live-room-preview";

type PreviewProps = ComponentProps<typeof LiveRoomPreview>;
type PreviewOptions = Omit<PreviewProps,"onLiveChange"|"onDirectPtz">;
type RoomPath = "/dashboard" | "/cameras";
type Slot = { target: HTMLElement; path: RoomPath; options: PreviewOptions; callbacks: () => PreviewProps };
type Slots = { active: Slot | null; retained: Slot | null };
type Status = { cameraId: string; live?: boolean; viewerId?: string; send?: DirectPtzSend | null; ready?: boolean };

const RoomViewContext = createContext<{path:string;register:(slot:Slot)=>()=>void} | null>(null);
const HANDOFF_LIMIT_MS = 1500;

function isRoomPath(path: string): path is RoomPath {
  return path === "/dashboard" || path === "/cameras";
}

/**
 * One portal container (and one video element) for the two authorized web views.
 * Moving the container, rather than mounting another player, keeps its stream,
 * viewer lease and private data channel intact. Other pages never retain it.
 */
export function RoomPreviewContinuity({children}: {children: ReactNode}) {
  const path = usePathname();
  const [container,setContainer] = useState<HTMLDivElement | null>(null);
  const [slots,setSlots] = useState<Slots>({active:null,retained:null});
  const activeSlot = useRef<Slot | null>(null);
  const status = useRef<Status | null>(null);

  useEffect(() => {
    const mount = document.createElement("div");
    mount.style.display = "contents";
    setContainer(mount);
    return () => mount.remove();
  },[]);

  const register = useCallback((slot: Slot) => {
    setSlots({active:slot,retained:slot});
    return () => setSlots(previous => previous.active === slot ? {active:null,retained:slot} : previous);
  },[]);

  const attached = slots.active?.path === path ? slots.active : null;
  const handedOff = !attached && isRoomPath(path) && slots.retained?.path !== path && slots.retained
    ? slots.retained : null;
  const view = attached ?? handedOff;
  const cameraId = view?.options.cameraId;

  useEffect(() => {
    if (!handedOff) return;
    const timer = window.setTimeout(() => setSlots(previous => previous.active ? previous : {active:null,retained:null}),HANDOFF_LIMIT_MS);
    return () => window.clearTimeout(timer);
  },[handedOff]);

  useLayoutEffect(() => {
    activeSlot.current = attached;
    if (!attached || !container) return;
    attached.target.appendChild(container);
    const current = status.current;
    if (current?.cameraId === attached.options.cameraId) {
      const callbacks = attached.callbacks();
      if (current.live !== undefined) callbacks.onLiveChange?.(current.live,current.viewerId);
      if (current.send !== undefined) callbacks.onDirectPtz?.(current.send,current.ready === true);
    }
    // Safari can pause a video while its container is moved. Resume the same
    // playing stream, without changing its source, mute state or viewer lease.
    container.dispatchEvent(new Event("flobama:room-preview-attached",{bubbles:true}));
  },[attached,container]);

  useEffect(() => {
    if (view) return;
    status.current = null;
    if (slots.retained && !slots.active)
      setSlots(previous => previous.active ? previous : {active:null,retained:null});
  },[view,slots.retained,slots.active]);

  const forwardLive = useCallback((live: boolean,viewerId?: string) => {
    if (!cameraId) return;
    const prior = status.current?.cameraId === cameraId ? status.current : {cameraId};
    status.current = {...prior,live,viewerId};
    const target = activeSlot.current;
    if (target?.options.cameraId === cameraId) target.callbacks().onLiveChange?.(live,viewerId);
  },[cameraId]);

  const forwardControls = useCallback((send: DirectPtzSend | null,ready: boolean) => {
    if (!cameraId) return;
    const prior = status.current?.cameraId === cameraId ? status.current : {cameraId};
    status.current = {...prior,send,ready};
    const target = activeSlot.current;
    if (target?.options.cameraId === cameraId) target.callbacks().onDirectPtz?.(send,ready);
  },[cameraId]);

  const context = useMemo(() => ({register,path}),[register,path]);
  return (
    <RoomViewContext.Provider value={context}>
      {children}
      {view && container && createPortal(
        <LiveRoomPreview key={view.options.cameraId} {...view.options} onLiveChange={forwardLive} onDirectPtz={forwardControls} />,
        container,
      )}
    </RoomViewContext.Provider>
  );
}

export function SharedRoomPreview(props: PreviewProps) {
  const context = useContext(RoomViewContext);
  const register = context?.register;
  const path = context?.path ?? "";
  const target = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current=props; });
  const {cameraId,title,compact,embedded,autoStart,showTiming} = props;
  useLayoutEffect(() => {
    if (!register || !target.current || !isRoomPath(path)) return;
    return register({
      path,target:target.current,
      options:{cameraId,title,compact,embedded,autoStart,showTiming,headerActions:latest.current.headerActions},
      callbacks:()=>latest.current,
    });
  },[register,path,cameraId,title,compact,embedded,autoStart,showTiming]);

  if (!register || !isRoomPath(path)) return <LiveRoomPreview {...props} />;
  return <div ref={target} className="contents" />;
}
