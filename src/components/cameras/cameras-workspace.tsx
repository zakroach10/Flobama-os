"use client";

import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  createCameraPairingCodeAction,
  deleteCameraSourceAction,
  endCameraPreviewAction,
  issueCameraCommandAction,
  saveRoomCameraPresetAction,
  finishRoomCameraPresetAction,
  releaseCameraLeaseAction,
  renewCameraLeaseAction,
  revokeCameraDeviceAction,
  startCameraPreviewAction,
} from "@/actions/cameras";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { CameraLeaseRow } from "@/lib/queries/cameras";
import type { StaffCameraDevice, StaffCameraInventoryItem, StaffCameraSource } from "@/lib/cameras/types";
import { describeCameraConnectorLink, formatCameraHeartbeat } from "@/lib/cameras/status";
import { linkStatusLabel } from "@/lib/cameras/map";
import { RoomTakeoverControl } from "@/components/cameras/room-takeover-control";
import type { DirectPtzSend } from "@/lib/cameras/room-direct-ptz";
import { SharedRoomPreview } from "@/components/cameras/shared-room-preview";
import { CameraViewLabels } from "@/components/cameras/camera-view-labels";
import { RoomPresetStrip } from "@/components/cameras/room-preset-strip";
import { useRoomCamFit } from "@/components/cameras/use-room-cam-fit";
import { useRoomTouchPreferences } from "@/components/cameras/room-touch-preferences";
import { CameraPtzPad } from "@/components/cameras/camera-ptz-pad";
import { CameraPreviewFrame } from "@/components/cameras/camera-preview-frame";
import { CameraInventoryForm } from "@/components/cameras/camera-inventory-form";
import { MacCameraDownload } from "@/components/cameras/mac-camera-download";
import { CAMERA_CONNECTOR_VERSION } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { roomViewDeviceReady } from "@/lib/cameras/room-view-session";

export function CamerasWorkspace({
  devices,
  cameras,
  inventory,
  leases,
  currentUserId,
  canOperate,
  canConfigure,
  canTakeOver = false,
  allowLiveRoom = false,
  showSetup = true,
  singleRoom = false,
  setupOnly = false,
  settingsHref,
  roomExitHref,
  apiBase,
}: {
  devices: StaffCameraDevice[];
  cameras: StaffCameraSource[];
  inventory: StaffCameraInventoryItem[];
  leases: CameraLeaseRow[];
  currentUserId: string;
  canOperate: boolean;
  canConfigure: boolean;
  canTakeOver?: boolean;
  allowLiveRoom?: boolean;
  showSetup?: boolean;
  singleRoom?: boolean;
  setupOnly?: boolean;
  settingsHref?: string;
  roomExitHref?: string;
  apiBase: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [speed, setSpeed] = useState(8);
  const { leftHanded, speed: preferredSpeed, setPreferredSpeed } = useRoomTouchPreferences();
  const [isSteering,setIsSteering] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [previewSessionId, setPreviewSessionId] = useState<string | null>(null);
  function acceptsRoomView(camera: StaffCameraSource | null) {
    return Boolean(allowLiveRoom && camera?.protocol === "ndi_ptz" && !camera.isProgramOutput &&
      !camera.isSimulated && camera.online && camera.capabilities.roomView &&
      devices.some(device => device.id === camera.deviceId && roomViewDeviceReady(device)));
  }
  const preferredCamera = cameras.find((camera) => canOperate && acceptsRoomView(camera)) ?? cameras[0];
  const resolvedSelectedId =
    selectedId && cameras.some((camera) => camera.id === selectedId) ? selectedId : (preferredCamera?.id ?? null);
  const roomStage = useRoomCamFit(singleRoom, resolvedSelectedId);
  const selected = cameras.find((camera) => camera.id === resolvedSelectedId) ?? null;
  const roomEligible = acceptsRoomView(selected);
  const roomDevice = devices.find(device=>device.id===selected?.deviceId);
  const [liveCameraId,setLiveCameraId] = useState<string|null>(null);
  const [liveRoomSession,setLiveRoomSession] = useState<string|null>(null);
  const [takeoverSession,setTakeoverSession] = useState<string|null>(null);
  const roomBecameLive = useCallback((live: boolean, sessionId?: string) => {
    setLiveCameraId(live ? resolvedSelectedId : null);
    setLiveRoomSession(live ? sessionId ?? null : null);
  }, [resolvedSelectedId]);
  const directPtz = useRef<{cameraId: string; send: DirectPtzSend} | null>(null);
  const [directStatus,setDirectStatus] = useState<{cameraId:string; ready:boolean} | null>(null);
  const [arming,setArming] = useState(false);
  const onDirectPtz = useCallback((send: DirectPtzSend | null, ready: boolean) => {
    if (!resolvedSelectedId) return;
    directPtz.current = send ? {cameraId:resolvedSelectedId,send} : null;
    setDirectStatus(send ? {cameraId:resolvedSelectedId,ready} : null);
  }, [resolvedSelectedId]);
  const useDirect = roomEligible && directStatus?.cameraId === selected?.id && liveCameraId === selected?.id;
  const directReady = useDirect && directStatus?.ready;
  async function armDirect() {
    if (!selected || arming || !useDirect) return;
    setArming(true);
    try {
      const result = await renewCameraLeaseAction({cameraId:selected.id});
      if (!result.ok) toast.error(result.message);
      else router.refresh();
    } catch { toast.error("Could not enable camera controls. Try again."); }
    finally { setArming(false); }
  }
  const activeDevice = useMemo(() => {
    const live = devices.filter((device) => !device.revokedAt);
    if (live.length === 0) return devices[0] ?? null;
    return [...live].sort(
      (a, b) => Date.parse(b.lastSeenAt ?? "") - Date.parse(a.lastSeenAt ?? ""),
    )[0];
  }, [devices]);
  const leaseByCamera = useMemo(() => new Map(leases.map((lease) => [lease.cameraId, lease])), [leases]);
  const myLease = selected ? leaseByCamera.get(selected.id) : undefined;
  const iHoldLease = Boolean(myLease && myLease.holderUserId === currentUserId);
  const link = activeDevice
    ? describeCameraConnectorLink({
        lastSeenAt: activeDevice.lastSeenAt,
        remoteControlEnabled: activeDevice.remoteControlEnabled,
        revokedAt: activeDevice.revokedAt,
      })
    : { online: false, label: "Not paired", tone: "muted" as const };
  const autoPreviewKey = useRef<string | null>(null);

  const startPreview = useCallback(
    async (cameraId: string) => {
      if (!canOperate) return;
      setPreviewSessionId((previous) => {
        if (previous) {
          void endCameraPreviewAction({ sessionId: previous }).catch(() => {});
        }
        return null;
      });
      const result = await startCameraPreviewAction({ cameraId, mode: "snapshot" });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setPreviewSessionId(result.previewSessionId ?? null);
      toast.success("Preview requested — waiting for Mac frames…");
      if (!singleRoom && typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) {
        window.requestAnimationFrame(() => {
          document.getElementById("camera-live")?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    },
    [canOperate, singleRoom],
  );

  useEffect(() => {
    // iPhone: refresh less often while a preview is open so Safari isn't fighting
    // the frame poll / server actions every couple seconds.
    if (setupOnly) return;
    const ms = singleRoom ? (liveCameraId ? 12_000 : 5_000) : previewSessionId ? 5_000 : 3_000;
    const id = window.setInterval(() => {
      if (document.visibilityState === "hidden" || isSteering) return;
      router.refresh();
    }, ms);
    return () => window.clearInterval(id);
  }, [router, previewSessionId, setupOnly, singleRoom, liveCameraId, isSteering]);

  // Auto-start preview for the selected camera once the Mac is online (phones often
  // land on the page without realizing they need an extra tap).
  useEffect(() => {
    if (setupOnly || roomEligible || !canOperate || !resolvedSelectedId || !link.online) return;
    const key = `${resolvedSelectedId}:${link.online}`;
    if (autoPreviewKey.current === key) return;
    if (previewSessionId) {
      autoPreviewKey.current = key;
      return;
    }
    autoPreviewKey.current = key;
    void startPreview(resolvedSelectedId);
  }, [setupOnly, roomEligible, canOperate, resolvedSelectedId, link.online, previewSessionId, startPreview]);

  useEffect(() => {
    if (setupOnly || !canOperate || !resolvedSelectedId || !iHoldLease) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void renewCameraLeaseAction({ cameraId: resolvedSelectedId });
    }, 8_000);
    return () => window.clearInterval(id);
  }, [canOperate, resolvedSelectedId, iHoldLease, setupOnly]);

  const stopAll = useCallback(async () => {
    if (!selected || !canOperate) return;
    const direct = directPtz.current;
    if (direct?.cameraId === selected.id && direct.send("ptz_stop")) return;
    const result = await issueCameraCommandAction({ cameraId: selected.id, kind: "ptz_stop" });
    if (!result.ok) toast.error(result.message);
  }, [selected, canOperate]);

  useEffect(() => {
    if (singleRoom || setupOnly) return; // The joystick only stops motion it started.
    // Do NOT use window.blur — iOS Safari fires it while interacting with the page
    // (and when the chrome shows), which was killing PTZ mid-hold.
    const onHidden = () => {
      if (document.visibilityState === "hidden") void stopAll();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onHidden);
    };
  }, [stopAll, singleRoom, setupOnly]);

  const preview = selected ? (roomEligible ? (
                <SharedRoomPreview key={selected.id} cameraId={selected.id} title={singleRoom ? "Room Cam" : selected.title} onLiveChange={roomBecameLive} onDirectPtz={canOperate ? onDirectPtz : undefined} compact={singleRoom} autoStart={singleRoom || selectedId === selected.id} />
              ) : (
              <div className={cn("relative overflow-hidden rounded-lg bg-black",singleRoom?"flo-room-cam-frame min-h-0 flex-1":"aspect-video")}>
                {previewSessionId && canOperate ? (
                  <CameraPreviewFrame
                    key={previewSessionId}
                    sessionId={previewSessionId}
                    alt={`Preview of ${selected.title}`}
                    online={link.online}
                    pollMs={1200}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-center text-sm text-white/70">
                    {!link.online
                      ? singleRoom ? "Waiting for the booth Mac." : "Mac Camera app is not heartbeating. Open FloBama Mac Camera on the venue Mac until Cam ● appears, then tap Refresh preview."
                      : canOperate
                        ? singleRoom ? "Waiting for a preview." : "Select a camera or tap Refresh preview."
                        : "Operators can start an authorized preview session."}
                  </div>
                )}
              </div>
              )) : null;
  const takeover = canTakeOver && roomEligible && liveCameraId===selected?.id && liveRoomSession && (
                <RoomTakeoverControl key={liveRoomSession} sessionId={liveRoomSession}
                  supported={Boolean(roomDevice?.statusDetail?.startsWith("Room View ready · PTZ takeover v1 ·"))}
                  localControlsOn={roomDevice?.remoteControlEnabled === true}
                  compact={singleRoom} onApproval={setTakeoverSession} />
              );
  const roomPresets = selected?.capabilities.roomView
    ? (roomEligible && selected.capabilities.roomPresetRecall ? selected.roomPresets ?? [] : [])
    : (selected?.supportsPresets ? selected.capabilities.presetsList : []);
  const controlsDisabled = !selected || (roomEligible && liveCameraId !== selected.id) ||
    (Boolean(useDirect) && !directReady) ||
    !(roomEligible ? roomDevice?.online : link.online) ||
    (!(roomEligible ? roomDevice : activeDevice)?.remoteControlEnabled &&
      !(roomEligible && liveRoomSession && takeoverSession === liveRoomSession)) ||
    selected.linkStatus === "ndi_pending" || selected.linkStatus === "visca_pending";
  const presetSaveUnavailable = !selected?.supportsPresetSave || !selected.capabilities.roomView
    ? "Update the booth Mac’s FloBama camera worker to save shots directly here."
    : !roomDevice?.remoteControlEnabled
      ? "Turn on external controls on the booth Mac to save a preset."
      : !roomEligible || liveCameraId !== selected.id || !liveRoomSession
        ? "Start live video before saving a preset."
        : controlsDisabled ? "Enable camera controls before saving a preset." : null;

  async function recallPreset(presetId: string) {
    if (!selected || controlsDisabled) return;
    const result = await issueCameraCommandAction({ cameraId: selected.id, kind: "ptz_preset_recall", payload: { presetId } },
      undefined, roomEligible && liveCameraId === selected.id ? liveRoomSession : null);
    if (!result.ok) toast.error(result.message);
  }
  const wantedSpeed = singleRoom ? preferredSpeed : speed;
  const selectedSpeed = selected?.capabilities.speeds.reduce((closest, available) =>
    Math.abs(available - wantedSpeed) < Math.abs(closest - wantedSpeed) ? available : closest,
    selected.capabilities.speeds[0] ?? wantedSpeed) ?? wantedSpeed;
  const roomControlsReconnecting = Boolean(useDirect && !directReady && iHoldLease &&
    (roomDevice?.remoteControlEnabled || (liveRoomSession && takeoverSession === liveRoomSession)));
  const fastControls = useDirect && !directReady &&
    (roomDevice?.remoteControlEnabled || (liveRoomSession && takeoverSession === liveRoomSession)) ? (
      singleRoom && roomControlsReconnecting ? (
        <p role="status" className="flo-room-control-notice flo-room-control-reconnecting text-xs text-muted-foreground">
          Reconnecting camera controls…
        </p>
      ) : (
        <Button type="button" variant="outline" size="sm" className="min-h-10 shrink-0 self-start" disabled={arming}
          onClick={() => void armDirect()}>{arming ? "Enabling…" : "Enable fast controls"}</Button>
      )
    ) : null;
  const controls = selected ? (
    <>{!singleRoom && takeover}
              {!singleRoom && fastControls}
              {canOperate && selected.supportsPtz && !selected.isProgramOutput ? (
                <CameraPtzPad
                  key={selected.id}
                  roomView={roomEligible}
                  fastRoom={Boolean(useDirect)}
                  joystick={singleRoom}
                  speed={selectedSpeed}
                  speeds={selected.capabilities.speeds}
                  presets={roomPresets}
                  supportsZoom={selected.supportsZoom}
                  supportsFocus={!roomEligible && selected.supportsFocus}
                  supportsPresetSave={!selected.capabilities.roomView && selected.supportsPresetSave}
                  onActiveChange={setIsSteering}
                  disabled={controlsDisabled}
                  onSpeedChange={singleRoom ? setPreferredSpeed : setSpeed}
                  onCommand={async (kind, payload, sampledAt) => {
                    const direct = directPtz.current;
                    if ((kind === "ptz_move" || kind === "ptz_zoom") &&
                        (useDirect || direct?.cameraId === selected.id)) {
                      if (direct?.cameraId === selected.id) direct.send(kind,payload);
                      return;
                    }
                    const result = await issueCameraCommandAction({
                      cameraId: selected.id,
                      kind,
                      payload,
                    } as Parameters<typeof issueCameraCommandAction>[0], sampledAt,
                      kind === "ptz_preset_recall" && roomEligible && liveCameraId === selected.id ? liveRoomSession : null);
                    if (!result.ok) toast.error(result.message);
                  }}
                  onStop={stopAll}
                  onRelease={async () => {
                    const result = await releaseCameraLeaseAction({ cameraId: selected.id });
                    if (!result.ok) toast.error(result.message);
                    else router.refresh();
                  }}
                />
              ) : (
                <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  {selected.isProgramOutput
                    ? "Program output cannot be controlled remotely."
                    : selected.linkStatus === "ndi_pending"
                      ? "NDI camera is configured but not live yet. Confirm the NDI source name and Mac NDI runtime; live control stays disabled until the link is verified."
                      : selected.supportsPtz
                        ? "Connect the Mac connector to enable PTZ."
                        : "This source does not advertise PTZ."}
                </div>
              )}</>
  ) : null;

  if (singleRoom) return (
    <main data-room-landscape-ready={selected ? "" : undefined} data-room-reconnecting={roomControlsReconnecting ? "" : undefined}
      data-room-steering={isSteering ? "true" : undefined} data-room-handedness={leftHanded ? "left" : "right"}
      className="flo-room-cam-console mx-auto flex min-h-0 w-full max-w-screen-2xl flex-1 flex-col gap-2">
      <header className="flo-room-cam-header flex min-h-9 shrink-0 items-center justify-between gap-3">
        {roomExitHref && <Link href={roomExitHref} className="flo-room-landscape-exit hidden" aria-label="Leave Room Cam">
          <ArrowLeftIcon aria-hidden="true" className="size-5" />
        </Link>}
        <h1 className="text-xl font-semibold tracking-tight">Room Cam</h1>
        <div className="flex min-w-0 items-center gap-1">
          {takeover}
          {settingsHref && <Link href={settingsHref} className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">Settings</Link>}
        </div>
      </header>
      {selected && canOperate && selected.supportsPtz && !selected.isProgramOutput && <RoomPresetStrip
        key={selected.id} presets={roomPresets} disabled={controlsDisabled}
        canSave={canConfigure && selected.protocol === "ndi_ptz" && !selected.isSimulated}
        saveUnavailable={presetSaveUnavailable}
        onRecall={id => { void recallPreset(id).catch(() => toast.error("Couldn’t recall the preset.")); }}
        startSave={async (slot, label) => {
          if (!liveRoomSession) return { ok: false, message: "Start live video first." };
          return saveRoomCameraPresetAction({ cameraId: selected.id, sessionId: liveRoomSession, slot, label, confirmOverwrite: true });
        }}
        checkSave={commandId => finishRoomCameraPresetAction({ commandId })}
        onSaved={() => { toast.success("Preset saved on the camera."); router.refresh(); }}
      />}
      {!selected ? <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">Room Cam isn’t available right now.</p> : (
        <div ref={roomStage} id="camera-live" data-room-view-activity className="flo-room-cam-stage grid min-h-0 flex-1 gap-2.5">
          <section aria-label="Room Cam live video" className="flo-room-cam-video flex min-h-0 min-w-0 flex-col">
            {preview}
            {!roomEligible && canOperate && link.online ? <Button type="button" variant="ghost" size="sm" className="flo-room-preview-retry mt-1" onClick={() => void startPreview(selected.id)}>Retry preview</Button> : null}
          </section>
          <aside aria-label="Camera controls" className="flo-glass-console flo-room-cam-controls min-h-0 min-w-0 space-y-2 rounded-xl border bg-card p-2.5 sm:p-3">
            {canOperate && selected.supportsPtz ? <>
              <div className="flo-room-control-status">
                {roomEligible && liveCameraId !== selected.id ? <p className="flo-room-control-notice text-xs text-muted-foreground">Controls unlock with live video.</p> : null}
                {roomEligible && liveCameraId === selected.id && !roomDevice?.remoteControlEnabled && takeoverSession !== liveRoomSession ? <p className="flo-room-control-notice text-xs text-muted-foreground">External controls are off on the booth Mac.</p> : null}
                {fastControls}
              </div>
              {controls}
            </> : <p className="text-sm text-muted-foreground">View only</p>}
          </aside>
        </div>
      )}
    </main>
  );

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      {!setupOnly && <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Cameras</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Choose a camera to view or control. Pairing, names and preset setup are below.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={link.tone === "ok" ? "default" : "secondary"}
            className={cn(
              link.tone === "error" && "bg-destructive text-destructive-foreground",
              link.tone === "warn" && "bg-amber-600 text-white",
            )}
          >
            {link.label}
          </Badge>
          <p className="text-xs text-muted-foreground">
            {activeDevice?.connectorVersion
              ? `Mac Camera ${activeDevice.connectorVersion}`
              : "Mac not reporting yet"}
          </p>
        </div>
      </header>}

      {!setupOnly && <div className="grid gap-4 lg:grid-cols-[minmax(0,235px)_minmax(0,1fr)]">
        <section className="rounded-xl border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold tracking-wide uppercase">Available cameras</h2>
          {cameras.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {singleRoom ? "Room Cam 1 isn’t available. No other feed will be shown." : link.online
                ? "Mac is online but has not reported cameras yet."
                : "Waiting for the Mac connector. Simulated cameras appear after the connector starts in sim mode."}
            </p>
          ) : (
            <ul className="space-y-2">
              {cameras.map((camera) => {
                const lease = leaseByCamera.get(camera.id);
                const controllable = camera.supportsPtz && !camera.isProgramOutput;
                return (
                  <li
                    key={camera.id}
                    className={cn(
                      "rounded-lg border",
                      resolvedSelectedId === camera.id ? "border-primary bg-primary/5" : "",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(camera.id);
                        if (canOperate && !acceptsRoomView(camera)) {
                          void startPreview(camera.id);
                        } else {
                          if (previewSessionId) {
                            void endCameraPreviewAction({sessionId:previewSessionId});
                            setPreviewSessionId(null);
                          }
                          if (acceptsRoomView(camera) && window.matchMedia("(max-width: 1023px)").matches) {
                            window.requestAnimationFrame(() => {
                              document.getElementById("camera-live")?.scrollIntoView({behavior:"smooth",block:"start"});
                            });
                          }
                        }
                      }}
                      className={cn(
                        "w-full px-3 py-3 text-left transition-colors",
                        resolvedSelectedId !== camera.id && "hover:bg-muted/50",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-medium">{camera.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {linkStatusLabel(camera.linkStatus)}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "mt-1 size-2 shrink-0 rounded-full",
                            camera.online
                              ? "bg-emerald-500"
                              : camera.linkStatus.includes("pending")
                                ? "bg-amber-500"
                                : "bg-muted-foreground/40",
                          )}
                          aria-hidden
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {controllable ? (
                          <Badge variant="secondary">PTZ</Badge>
                        ) : (
                          <Badge variant="outline">Preview only</Badge>
                        )}
                        {camera.isSimulated ? <Badge variant="outline">Simulated</Badge> : null}
                        {camera.supportsZoom ? <Badge variant="secondary">Zoom</Badge> : null}
                        {(camera.roomPresets?.length ?? 0) > 0 || (!camera.capabilities.roomView && camera.supportsPresets) ? <Badge variant="secondary">Presets</Badge> : null}
                        {lease ? (
                          <Badge variant="outline">
                            {lease.holderUserId === currentUserId ? "You control" : "In use"}
                          </Badge>
                        ) : null}
                      </div>
                      {camera.lastError ? (
                        <p className="mt-2 text-xs text-destructive">{camera.lastError}</p>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section id="camera-live" data-room-view-activity className="order-2 space-y-4 rounded-xl border bg-card p-4 sm:p-5 scroll-mt-16">
          {!selected ? (
            <p className="text-sm text-muted-foreground">Select a camera to preview and control.</p>
          ) : (
            <>
              <div
                className={cn(
                  "rounded-lg border px-4 py-3",
                  iHoldLease ? "border-orange-600/50 bg-orange-500/10" : "bg-muted/30",
                )}
              >
                <p className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
                  {iHoldLease ? "You are controlling" : "Selected camera"}
                </p>
                <p className="text-xl font-semibold tracking-tight">{selected.title}</p>
                <p className="text-sm text-muted-foreground">
                  {linkStatusLabel(selected.linkStatus)}
                </p>
                {selected.lastError ? (
                  <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{selected.lastError}</p>
                ) : selected.linkStatus === "ndi_live" && !selected.supportsPtz ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Discovered on Mac — preview available. Add it in Camera setup with PTZ enabled if this
                    unit supports NDI PTZ.
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {selected.isProgramOutput
                    ? "Ecamm/program feed — framing reference only; PTZ is disabled."
                    : selected.linkStatus === "ndi_pending" || selected.linkStatus === "visca_pending"
                      ? "Configured, but not live on the Mac yet. Preview shows identity + status until NDI/VISCA is linked."
                      : selected.supportsPtz
                        ? "Hold the pad to move. The preview label must match this camera name."
                        : "Preview-only source (no PTZ)."}
                </p>
                <div className="flex flex-wrap gap-2">
                  {canOperate && !roomEligible ? (
                    <Button type="button" variant="outline" onClick={() => void startPreview(selected.id)}>
                      Refresh preview
                    </Button>
                  ) : !canOperate ? (
                    <p className="text-sm text-muted-foreground">View-only role</p>
                  ) : null}
                </div>
              </div>

              {preview}
              {controls}
            </>
          )}
        </section>
      </div>}

      {showSetup ? <details open={setupOnly || undefined} className="rounded-xl border bg-card">
        <summary className="cursor-pointer px-4 py-3 font-semibold">Camera setup</summary>
        <div className="grid gap-5 border-t p-4">
          {setupOnly && cameras.length > 0 ? <label className="w-fit space-y-1 text-sm font-medium">
            Camera source
            <select className="mt-1 block min-h-10 max-w-full rounded-md border bg-background px-3 text-sm" value={resolvedSelectedId ?? ""} onChange={(event) => setSelectedId(event.target.value)}>
              {cameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.title}</option>)}
            </select>
          </label> : null}
          {canConfigure && selected ? <CameraViewLabels key={selected.id} camera={selected} /> : null}
          {canOperate && selected ? (
            <Button
              type="button"
              variant="outline"
              className="w-fit text-destructive hover:text-destructive"
              disabled={pending}
              onClick={() => {
                if (!window.confirm(`Delete “${selected.title}”?`)) return;
                startTransition(async () => {
                  if (previewSessionId) {
                    await endCameraPreviewAction({ sessionId: previewSessionId });
                    setPreviewSessionId(null);
                  }
                  const result = await deleteCameraSourceAction({ cameraId: selected.id });
                  if (!result.ok) toast.error(result.message);
                  else {
                    toast.success(result.message);
                    setSelectedId(null);
                    router.refresh();
                  }
                });
              }}
            >
              Delete selected camera
            </Button>
          ) : null}
          <section className="rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">Mac connector</h2>
                <p className="text-sm text-muted-foreground">
                  {activeDevice
                    ? `${activeDevice.label}${activeDevice.hostname ? ` · ${activeDevice.hostname}` : ""}`
                    : "No Mac paired yet."}
                </p>
                <p className="text-sm text-muted-foreground">{formatCameraHeartbeat(activeDevice?.lastSeenAt ?? null)}</p>
                {!link.online && activeDevice && !activeDevice.revokedAt ? (
                  <p className="text-sm text-amber-700 dark:text-amber-400">
                    No recent heartbeat from this Mac credential. If the menu bar says Connected, reinstall Mac
                    Camera {CAMERA_CONNECTOR_VERSION} (or create a new pairing code — older zombie credentials are
                    ignored in favor of the newest heartbeat).
                  </p>
                ) : null}
                {activeDevice?.statusDetail ? (
                  <p className="text-sm text-muted-foreground">Mac status: {activeDevice.statusDetail}</p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Connector on Mac:{" "}
                  <span className="font-mono">{activeDevice?.connectorVersion || "not reported yet"}</span>
                  {activeDevice?.connectorVersion &&
                  activeDevice.connectorVersion !== CAMERA_CONNECTOR_VERSION ? (
                    <span className="text-amber-700 dark:text-amber-400"> · outdated — reinstall below</span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  On the Mac, look for <span className="font-medium">Cam ●</span> in the menu bar while the
                  connector is running (click it for NDI names). Local Network must be allowed for{" "}
                  <span className="font-medium">FloBama Mac Camera</span> — macOS will not let you add it
                  manually; open the app once so it appears in System Settings → Privacy &amp; Security → Local
                  Network.
                </p>
              </div>
              <Badge
                variant={link.tone === "ok" ? "default" : "secondary"}
                className={cn(
                  link.tone === "error" && "bg-destructive text-destructive-foreground",
                  link.tone === "warn" && "bg-amber-600 text-white",
                )}
              >
                {link.label}
              </Badge>
            </div>

            <div className="mt-4 rounded-lg border bg-muted/30 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold tracking-wide uppercase">NDI sources on Mac</h3>
                <p className="text-xs text-muted-foreground">
                  {activeDevice?.discoveredNdi?.length
                    ? `${activeDevice.discoveredNdi.length} broadcast source${activeDevice.discoveredNdi.length === 1 ? "" : "s"}`
                    : link.online
                      ? "None reported yet"
                      : "Waiting for Mac heartbeat"}
                </p>
              </div>
              {activeDevice?.discoveredNdi && activeDevice.discoveredNdi.length > 0 ? (
                <ul className="mt-3 space-y-2">
                  {activeDevice.discoveredNdi.map((source) => (
                    <li
                      key={source.sourceKey}
                      className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm"
                    >
                      <div>
                        <p className="font-medium">{source.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {source.urlAddress || "No URL address reported"}
                          {" · "}
                          <span className="font-mono">{source.sourceKey}</span>
                        </p>
                      </div>
                      <Badge variant="secondary">Live on LAN</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">
                  {link.online
                    ? activeDevice?.connectorVersion &&
                      activeDevice.connectorVersion !== CAMERA_CONNECTOR_VERSION
                      ? `Mac is on connector ${activeDevice.connectorVersion}, which cannot report NDI correctly. Reinstall Mac Camera ${CAMERA_CONNECTOR_VERSION} (delete the old app in Applications first).`
                      : "The Mac has not listed any NDI broadcasts yet. Allow Local Network for FloBama Mac Camera, and confirm cameras/Ecamm are publishing NDI on the same LAN."
                    : `Pair and start Mac Camera ${CAMERA_CONNECTOR_VERSION} to see LAN NDI source names here.`}
                </p>
              )}
            </div>

            <div className="mt-4">
              <MacCameraDownload connectorVersion={activeDevice?.connectorVersion} />
            </div>

            {canConfigure ? (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    startTransition(async () => {
                      const result = await createCameraPairingCodeAction();
                      if (!result.ok) toast.error(result.message);
                      else {
                        setPairingCode(result.pairingCode ?? null);
                        toast.success(result.message);
                        router.refresh();
                      }
                    });
                  }}
                >
                  {pending ? "Creating…" : "Create pairing code"}
                </Button>
                {activeDevice && !activeDevice.revokedAt ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      startTransition(async () => {
                        const result = await revokeCameraDeviceAction({ deviceId: activeDevice.id });
                        if (!result.ok) toast.error(result.message);
                        else {
                          toast.success(result.message);
                          router.refresh();
                        }
                      });
                    }}
                  >
                    Revoke Mac credential
                  </Button>
                ) : null}
              </div>
            ) : null}

            {pairingCode ? (
              <div className="mt-4 rounded-lg border border-dashed bg-muted/40 p-4">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">One-time pairing code</p>
                <p className="mt-1 font-mono text-2xl tracking-[0.25em]">{pairingCode}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  On the Mac: open the FloBama Mac Camera app from the .dmg and enter this code when prompted.
                  API base should be{" "}
                  <span className="font-mono text-xs">{apiBase || "(set NEXT_PUBLIC_SITE_URL)"}</span>
                </p>
              </div>
            ) : null}
          </section>
          <CameraInventoryForm inventory={inventory} canEdit={canOperate} />
        </div>
      </details> : null}
    </div>
  );
}
