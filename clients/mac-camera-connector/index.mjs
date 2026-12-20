import { bindDirectRoomPtz } from "./lib/room-direct-ptz.mjs";
import { spawnSync } from "node:child_process";
import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { applySimCommand } from "./lib/sim-cameras.mjs";
import { buildLocalCameras } from "./lib/inventory.mjs";
import {
  createAdapter,
  discoverNdiSources,
  captureNdiPreviewPng,
  ndiRuntimeStatus,
  probeLocalNetworkPermission,
} from "./lib/adapters.mjs";
import { createRoomPtzWorker, roomQueueDisposition, ROOM_CONTROL_POLL_MS } from "./lib/room-ptz.mjs";
import { openRoomAudio, readRoomAudioEndpoint } from "./lib/room-audio.mjs";
import { createRoomMediaWorker } from "./lib/room-media-worker.mjs";
import { createMoveWatchdog } from "./lib/watchdog.mjs";
import { encodeRgbaPng, renderCameraPreviewPng } from "./lib/preview-render.mjs";
import { startMenubarHelper, writeMenubarStatus } from "./lib/menubar.mjs";

const VERSION = "1.4.6";
const NDI_PREVIEW_TIMEOUT_MS = 1800;
const MAX_NDI_CAPTURES_PER_TICK = 1;
const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const configPath = resolve(args.find((arg) => arg.endsWith(".json")) || join(__dirname, "mac-camera.config.json"));

const remoteBlockPath = join(homedir(), "Library", "Application Support", "FloBama Mac Camera", "external-control-disabled");
const externalCommandsAllowed = (config) => config.remoteControlEnabled && !existsSync(remoteBlockPath);

function expandHome(path) {
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

async function loadConfig() {
  const raw = JSON.parse(await readFile(configPath, "utf8"));
  return {
    apiBase: String(raw.apiBase ?? "").replace(/\/$/, ""),
    token: String(raw.token ?? ""),
    deviceId: String(raw.deviceId ?? ""),
    label: String(raw.label ?? "FloBama Mac"),
    remoteControlEnabled: raw.remoteControlEnabled !== false,
    useSimulatedCameras: raw.useSimulatedCameras !== false,
    menubarEnabled: raw.menubarEnabled !== false,
    pollMs: Number(raw.pollMs ?? 750),
    moveWatchdogMs: Number(raw.moveWatchdogMs ?? 1200),
    logDir: expandHome(String(raw.logDir ?? "~/Library/Logs/FloBamaMacConnector")),
  };
}

async function ensureLog(config) {
  await mkdir(config.logDir, { recursive: true });
  const logFile = join(config.logDir, "connector.log");
  return async (message) => {
    const line = `[${new Date().toISOString()}] ${message}`;
    console.log(message);
    await appendFile(logFile, `${line}\n`).catch(() => {});
  };
}

async function pair(config, log) {
  const codeArg = args.find((arg) => arg.startsWith("--code="));
  const code = args.includes("--pair-code-stdin")
    ? (await readFile("/dev/stdin", "utf8")).trim()
    : codeArg ? codeArg.slice("--code=".length) : args[args.indexOf("--pair") + 1];
  if (!code || code.startsWith("-")) {
    console.error("Usage: node index.mjs --pair --code=ABCD1234");
    process.exit(1);
  }
  if (!/^https?:\/\//.test(config.apiBase)) {
    console.error("Set apiBase in the config file first (https://your-app-host).");
    process.exit(1);
  }

  const response = await fetch(`${config.apiBase}/api/agent/v1/cameras/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code,
      label: config.label,
      hostname: hostname(),
      connectorVersion: VERSION,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    await log(`Pair failed (${response.status}): ${body.error || "unknown"}`);
    process.exit(1);
  }

  const previous = JSON.parse(await readFile(configPath, "utf8"));
  await writeFile(
    configPath,
    `${JSON.stringify(
      {
        ...previous,
        apiBase: config.apiBase,
        token: body.token,
        deviceId: body.deviceId,
        label: config.label,
        pollMs: body.pollMs ?? config.pollMs,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  await log(`Paired as device ${body.deviceId}. Credential stored in ${configPath}.`);
  console.log("Pairing complete.");
}

async function doctor(config, log) {
  await log(`FloBama Mac Camera ${VERSION}`);
  await log(`Config: ${configPath}`);
  await log(`Host: ${hostname()}`);
  await log(`API: ${config.apiBase || "(missing)"}`);
  await log(`Token: ${config.token ? "present" : "missing — run --pair"}`);
  await log(`Remote control: ${config.remoteControlEnabled ? "enabled" : "DISABLED locally"}`);
  await log(`Builtin sims when inventory empty of sims: ${config.useSimulatedCameras ? "ON" : "off"}`);
  await log(`Menu bar: ${config.menubarEnabled ? "enabled" : "disabled"}`);
  const probe = await probeLocalNetworkPermission();
  await log(`Local Network: ${probe.note}`);
  const runtime = ndiRuntimeStatus();
  await log(`NDI runtime: ${runtime.note}`);
  const ndi = await discoverNdiSources({ force: true, waitMs: 3000 });
  await log(`NDI discovery: ${ndi.note}`);
  for (const source of ndi.sources.slice(0, 20)) {
    await log(`  · ${source.name}${source.urlAddress ? ` (${source.urlAddress})` : ""}`);
  }
  if (!ndi.sources.length) {
    await log("Tip: System Settings → Privacy & Security → Local Network → enable Terminal, then re-run --doctor.");
  }
}

function toReport(camera) {
  const { state: _state, ndiUrlAddress: _url, ...rest } = camera;
  return rest;
}

async function publishStatus(config, cameras, controlledKeys, syncOk, ndiNote, discoveredNdi = [], roomReady = false) {
  const onlineCount = cameras.filter((c) => c.online).length;
  const pendingNdi = cameras.filter((c) => c.linkStatus === "ndi_pending").length;
  const liveNdi = cameras.filter((c) => c.linkStatus === "ndi_live").length;
  const ndiCount = discoveredNdi.length;
  const controlling = controlledKeys?.[0] ? cameras.find((c) => c.sourceKey === controlledKeys[0]) : null;
  let title = "Cam ○";
  let detail = "Mac connector offline from FloBama OS";
  if (syncOk) {
    if (!externalCommandsAllowed(config)) {
      title = "Cam ✕";
      detail = "Connected · remote PTZ disabled on this Mac";
    } else if (controlling) {
      title = "Cam ◉";
      detail = `Controlling ${controlling.title}`;
    } else {
      title = "Cam ●";
      detail =
        `Connected · ${onlineCount} live / ${cameras.length} cameras` +
        (ndiCount ? ` · ${ndiCount} NDI on LAN` : " · 0 NDI on LAN") +
        (pendingNdi ? ` · ${pendingNdi} pending` : "");
    }
  }
  if (ndiNote) {
    detail = `${detail} · ${ndiNote}`.slice(0, 480);
  }
  await writeMenubarStatus({
    title,
    detail,
    syncOk,
    processId:process.pid,
    roomReady,
    cameraCount: cameras.length,
    onlineCount,
    pendingNdi,
    liveNdi,
    ndiNote: ndiNote || null,
    ndiSources: discoveredNdi.map((source) => ({
      name: source.name,
      urlAddress: source.urlAddress || null,
      sourceKey: source.sourceKey,
    })),
    controlling: controlling?.title || null,
    updatedAt: new Date().toISOString(),
  });
  return detail;
}

function labeledPreviewPng(camera, controlling) {
  return renderCameraPreviewPng(camera, {
    controlling,
    linkStatus: camera.linkStatus,
  });
}

/**
 * Prefer a live NDI frame, but never block the poll loop — stuck receive() was
 * freezing heartbeats (Connected flashing) and starving preview uploads.
 */
async function buildPreviewPng(camera, controlling, { allowNdiCapture = true } = {}) {
  const fallback = labeledPreviewPng(camera, controlling);
  if (!allowNdiCapture || camera.linkStatus !== "ndi_live" || !camera.connectionTarget) {
    return fallback;
  }
  try {
    const live = await captureNdiPreviewPng(
      { name: camera.connectionTarget, urlAddress: camera.ndiUrlAddress },
      {
        timeoutMs: NDI_PREVIEW_TIMEOUT_MS,
        encodeRgbaPng: (w, h, rgba) =>
          encodeRgbaPng(w, h, rgba, {
            title: camera.title,
            controlling,
          }),
      },
    );
    if (live) return live;
  } catch {
    /* labeled fallback */
  }
  return fallback;
}

async function run() {
  let config;
  try {
    config = await loadConfig();
  } catch {
    console.error(`Missing config at ${configPath}. Copy config.example.json to mac-camera.config.json`);
    process.exit(1);
  }
  const log = await ensureLog(config);

  if (args.includes("--doctor")) {
    await doctor(config, log);
    return;
  }
  if (args.includes("--pair")) {
    await pair(config, log);
    return;
  }

  if (!/^https?:\/\//.test(config.apiBase)) {
    console.error("apiBase must start with http:// or https://");
    process.exit(1);
  }
  if (!config.token) {
    console.error("No device token. Run: node index.mjs --pair --code=YOURCODE");
    process.exit(1);
  }

  let inventory = [];
  let discoveredNdi = [];
  let ndiObservedAt = null;
  let hiddenSourceKeys = [];
  let ndiNote = "NDI discovery starting…";
  let cameras = buildLocalCameras({
    inventory,
    discoveredNdi,
    hiddenSourceKeys,
    includeBuiltinSims: config.useSimulatedCameras,
  });
  let byKey = new Map(cameras.map((camera) => [camera.sourceKey, camera]));
  let controlledKeys = [];

  const probe = await probeLocalNetworkPermission();
  await log(probe.note);

  if (config.menubarEnabled) {
    await publishStatus(config, cameras, controlledKeys, false, ndiNote, discoveredNdi);
    startMenubarHelper(log);
  }

  let roomPresetStore = false;
  let roomPtz = null, roomPtzSource = null, roomPtzSession = null, roomMedia = null, takeover = null, directGrant = null;
  function stopRoomPtz() {
    roomPtz?.close();
    roomPtz = null;
    roomPtzSource = null;
    roomPtzSession = null;
  }
  const watchdog = createMoveWatchdog({
    timeoutMs: config.moveWatchdogMs,
    log: (message) => {
      void log(message);
    },
    onFire: (sourceKey) => {
      const camera = byKey.get(sourceKey);
      if (!camera) return;
      if (roomPtz && camera.connectionTarget === roomPtzSource) {
        void roomPtz.issue({kind:"ptz_stop"});
        return;
      }
      applySimCommand(camera, "ptz_stop", {});
      const adapter = createAdapter(camera);
      void adapter.stop();
    },
  });

  const stopWhenBlocked = setInterval(() => {
    if (!allowRoomPtz()) stopRoomPtz();
    if (!externalCommandsAllowed(config)) watchdog.stopAll();
  }, 150);
  stopWhenBlocked.unref();

  async function reloadRemoteFlag() {
    try {
      const fresh = await loadConfig();
      config.remoteControlEnabled = fresh.remoteControlEnabled !== false;
      config.useSimulatedCameras = fresh.useSimulatedCameras !== false;
      config.menubarEnabled = fresh.menubarEnabled !== false;
    } catch {
      /* keep prior */
    }
  }

  await log(`FloBama Mac Camera ${VERSION} polling ${config.apiBase}`);
  await log(
    config.remoteControlEnabled
      ? "Remote control ENABLED. Set remoteControlEnabled=false in config to disable locally."
      : "Remote control DISABLED on this Mac.",
  );
  await log("Discovering NDI sources on this Mac and merging with Cameras inventory.");

  const roomUpdates = new Map();
  let selectRoomSource = () => null;
  const nativePath = join(homedir(), "Library", "Application Support", "FloBama Mac Camera", "room-native");
  const audioEndpointPath = join(homedir(), "Library", "Application Support", "FloBama Mac Camera", "room-audio-endpoint.json");
  if (process.env.FLOBAMA_LAN_ROOM_VIEW === "1") {
    try {
      const configured = JSON.parse(process.env.FLOBAMA_ROOM_VIEW_NDI_SOURCES || "[]");
      const sourceNames = new Set(Array.isArray(configured)
        ? configured.filter(s => typeof s === "string" && s.trim() && s.length <= 200).slice(0, 2) : []);
      if (!sourceNames.size || !existsSync(nativePath)) throw Error("Configure exact local source names and the SDK helper first.");
      roomPresetStore = spawnSync(nativePath, ["room-preset-store-version"], {encoding:"utf8",timeout:1500}).stdout?.trim() === "room-preset-store-v1";
      const imported = await import("@roamhq/wrtc");
      const rtc = imported.default ?? imported;
      roomMedia = createRoomMediaWorker({
        rtc, nativePath,
        openAudio() {
          const endpoint = readRoomAudioEndpoint(audioEndpointPath);
          if (!endpoint) return undefined;
          return hooks => openRoomAudio({ endpoint, ...hooks });
        },
        openPtz(sessionId, exactSource, channel) {
          const matches = () => roomMedia.activeSession() === sessionId && roomMedia.activeSource() === exactSource;
          return bindDirectRoomPtz(channel, {
            authorized: () => matches() && roomPtzSession === sessionId && roomPtz?.ready() && allowRoomPtz() && directGrant?.id === sessionId &&
              directGrant.until > performance.now(),
            issue(command) {
              if (command.kind === "ptz_stop") {
                if (roomPtzSource === exactSource && roomPtzSession === sessionId) void roomPtz?.issue(command);
              } else if (matches() && roomPtzSession === sessionId && roomPtzSource === exactSource) {
                void roomPtz?.issue(command);
              }
            },
          });
        },
        async resolveIce(sessionId) {
          try {
            const response = await fetch(`${config.apiBase}/api/agent/v1/cameras/room-ice`, {
              method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${config.token}` },
              body: JSON.stringify({ sessionId }), signal: AbortSignal.timeout(6500), redirect: "error",
            });
            if (!response.ok) return [];
            const data = await response.json();
            return Array.isArray(data.iceServers) ? data.iceServers : [];
          } catch { return []; }
        },
        selectApprovedSource: selectRoomSource = (key) => {
          const c = byKey.get(key);
          if (!c || c.isSimulated || c.isProgramOutput || c.protocol !== "ndi_ptz" ||
              c.linkStatus !== "ndi_live" || !sourceNames.has(c.connectionTarget)) return null;
          return discoveredNdi.filter(s => s.name === c.connectionTarget).length === 1 ? c.connectionTarget : null;
        },
        localSourceAddress(exactSource) {
          if (!ndiObservedAt || Date.now() - ndiObservedAt > 8_000) return null;
          const matches = discoveredNdi.filter((source) => source.name === exactSource);
          return matches.length === 1 ? matches[0].urlAddress : null;
        },
        onStatus(update) { roomUpdates.set(update.sessionId, update); },
      });
    } catch (error) {
      await log(`Room View disabled: ${error instanceof Error ? error.message : "bench setup incomplete"}`);
    }
  }
  function allowRoomPtz() {
    return externalCommandsAllowed(config) ||
      Boolean(takeover && takeover.id === roomMedia?.activeSession() && takeover.until > Date.now());
  }
  function prepareRoomPtz() {
    const exactSource = roomMedia?.activeSource();
    const id = roomMedia?.activeSession();
    if (!id || !exactSource || exactSource !== roomPtzSource || roomPtzSession !== id || !allowRoomPtz()) stopRoomPtz();
    if (!id || !exactSource || roomPtz || !allowRoomPtz()) return;
    roomPtzSource = exactSource;
    roomPtzSession = id;
    roomPtz = createRoomPtzWorker({
      nativePath, exactSource,
      canMove: () => allowRoomPtz() && roomMedia?.activeSession() === id && roomMedia?.activeSource() === exactSource,
      canStore: () => roomPresetStore && externalCommandsAllowed(config) && roomMedia?.activeSession() === id && roomMedia?.activeSource() === exactSource,
    });
  }
  let motionSession = null;
  let motionResults = [];
  let motionInFlight = false;
  let nextLockedMotionPoll = 0;
  const pollRoomMotion = async () => {
    const sessionId = roomMedia?.activeSession();
    if (!sessionId || motionInFlight) return;
    if (!allowRoomPtz()) {
      if (Date.now() < nextLockedMotionPoll) return;
      nextLockedMotionPoll = Date.now() + 1000;
    }
    motionInFlight = true;
    if (sessionId !== motionSession) {
      motionSession = sessionId;
      motionResults = [];
      directGrant = null;
    }
    const sentAt = performance.now();
    try {
      const response = await fetch(`${config.apiBase}/api/agent/v1/cameras/room-motion`,{
        method:"POST", headers:{"content-type":"application/json",authorization:`Bearer ${config.token}`},
        body:JSON.stringify({sessionId,results:motionResults,...(roomPresetStore ? {presetStore:true} : {})}), signal:AbortSignal.timeout(1600),
      });
      if (!response.ok) {
        takeover = null;
        directGrant = null;
        void roomPtz?.issue({kind:"ptz_stop"});
        return;
      }
      const {commands = [], takeoverUntil, directControlMs} = await response.json();
      if (roomMedia.activeSession() !== sessionId) return;
      // Refresh continuously; a disconnection can't leave the soft lock bypassed.
      const deadline = typeof takeoverUntil === "string" ? Date.parse(takeoverUntil) : NaN;
      takeover = Number.isFinite(deadline) && deadline > Date.now()
        ? {id:sessionId,until:Math.min(deadline, Date.now()+1650)} : null;
      directGrant = roomMedia.directPtz() && Number.isFinite(directControlMs) && directControlMs > 0
        ? {id:sessionId,until:sentAt+Math.min(1500,directControlMs)} : null;
      prepareRoomPtz();
      const worker = roomPtz;
      motionResults = [];
      if (!worker || !allowRoomPtz()) return;
      const stillActive = () => roomMedia.activeSession() === sessionId && roomPtz === worker && allowRoomPtz();
      const latest = commands.at(-1);
      for (const command of commands) {
        if (!stillActive()) return;
        const presetStore = command.kind === "ptz_preset_save";
        const receipt = presetStore ? {presetStore:true} : {};
        if (presetStore && command.payload?.roomSessionId !== sessionId) continue;
        if (command !== latest || roomQueueDisposition(command,latest,Date.now())) {
          motionResults.push({id:command.id,status:"expired",...receipt,reason:"Stale or superseded Room View command."});
          continue;
        }
        const result = await worker.issue(command);
        motionResults.push({id:command.id,status:result.ok?"completed":"rejected",...receipt,reason:result.reason});
        if (result.ok) void log(`Room View ${command.kind} ${command.payload?.direction ?? ""}`.trim());
      }
    } catch {
      takeover = null;
      directGrant = null;
      void roomPtz?.issue({kind:"ptz_stop"});
    } finally {
      motionInFlight = false;
    }
  };
  if (roomMedia) setInterval(() => void pollRoomMotion(), ROOM_CONTROL_POLL_MS).unref();
  const reportCamera = (camera) => {
    const report=toReport(camera);
    if (!roomMedia || !selectRoomSource(camera.sourceKey)) return report;
    return {...report,supportsPtz:true,supportsZoom:true,supportsPresets:true,supportsPresetSave:roomPresetStore,capabilities:{...report.capabilities,ptz:true,zoom:true,roomView:true,roomPresetRecall:true,presets:true,presetSave:roomPresetStore}};
  };
  let pendingRoomCommandResults = [];
  let lastNdiLog = "";
  let syncFailStreak = 0;
  let firstDiscover = true;
  while (true) {
    try {
      await reloadRemoteFlag();
      const commandResults = [];
      const previewUpdates = [];

      const discovery = await discoverNdiSources({
        waitMs: firstDiscover ? 2500 : 500,
        maxAgeMs: firstDiscover ? 0 : 6_000,
      });
      firstDiscover = false;
      discoveredNdi = discovery.sources;
      ndiObservedAt = discovery.observedAt ?? null;
      ndiNote = discovery.note;
      if (discovery.note !== lastNdiLog) {
        await log(`NDI: ${discovery.note}`);
        for (const source of discoveredNdi.slice(0, 20)) {
          await log(`  · ${source.name}${source.urlAddress ? ` (${source.urlAddress})` : ""}`);
        }
        lastNdiLog = discovery.note;
      }

      cameras = buildLocalCameras({
        inventory,
        discoveredNdi,
        hiddenSourceKeys,
        includeBuiltinSims: config.useSimulatedCameras && inventory.length === 0,
      });
      const prev = byKey;
      byKey = new Map();
      for (const camera of cameras) {
        const old = prev.get(camera.sourceKey);
        if (old?.state) camera.state = old.state;
        byKey.set(camera.sourceKey, camera);
      }

      const syncPayloadBase = {
        hostname: hostname(),
        connectorVersion: VERSION,
        remoteControlEnabled: externalCommandsAllowed(config),
        discoveredNdi: discoveredNdi.map((source) => ({
          name: source.name,
          urlAddress: source.urlAddress || null,
          sourceKey: source.sourceKey,
        })),
        ndiNote,
      };

      // Status detail for the server; menu bar Connected only after a 2xx response.
      const roomReady = Boolean(roomMedia && cameras.some(c=>selectRoomSource(c.sourceKey)));
      const statusDetailForServer = [
        roomReady ? "Room View ready · PTZ takeover v1" : "",
        roomReady ? "Room direct PTZ v1" : "",
        roomReady && readRoomAudioEndpoint(audioEndpointPath) ? "Room audio v1" : "",
        `Mac ${VERSION}`,
        ndiNote,
        discoveredNdi.length ? `${discoveredNdi.length} NDI on LAN` : "0 NDI on LAN",
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 500);

      const sentRoomUpdates = [...roomUpdates.values()];
      const response = await fetch(`${config.apiBase}/api/agent/v1/cameras/sync`, {
        ...(roomMedia ? { signal: AbortSignal.timeout(3500) } : {}),
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.token}`,
        },
        body: JSON.stringify({
          ...syncPayloadBase,
          statusDetail: statusDetailForServer,
          cameras: cameras.map(reportCamera),
          commandResults: roomMedia ? pendingRoomCommandResults : [],
          previewUpdates: roomMedia ? sentRoomUpdates : [],
        }),
      });

      if (!response.ok) {
        roomMedia?.stop();stopRoomPtz();roomUpdates.clear();
        const text = await response.text();
        syncFailStreak += 1;
        await log(`Sync failed (${response.status}): ${text}`);
        for (const camera of cameras) {
          applySimCommand(camera, "ptz_stop", {});
        }
        watchdog.stopAll();
        await publishStatus(
          config,
          cameras,
          controlledKeys,
          false,
          `Not reaching FloBama OS (${response.status})`,
          discoveredNdi,
        );
        await delay(config.pollMs);
        continue;
      }
      syncFailStreak = 0;
      if (roomMedia) {
        pendingRoomCommandResults = commandResults;
        for (const update of sentRoomUpdates) {
          if (roomUpdates.get(update.sessionId) === update) roomUpdates.delete(update.sessionId);
        }
      }
      await publishStatus(config, cameras, controlledKeys, true, ndiNote, discoveredNdi, roomReady);

      const desired = await response.json();
      inventory = desired.inventory ?? [];
      controlledKeys = desired.controlledSourceKeys ?? [];
      hiddenSourceKeys = desired.hiddenSourceKeys ?? [];
      cameras = buildLocalCameras({
        inventory,
        discoveredNdi,
        hiddenSourceKeys,
        includeBuiltinSims: config.useSimulatedCameras && inventory.length === 0,
      });
      // Preserve motion state across rebuilds for matching keys.
      const afterInventory = byKey;
      byKey = new Map();
      for (const camera of cameras) {
        const old = afterInventory.get(camera.sourceKey);
        if (old?.state) camera.state = old.state;
        byKey.set(camera.sourceKey, camera);
      }

      roomMedia?.sync(desired.previewSessions ?? []);
      prepareRoomPtz();
      const commands = desired.commands ?? [];
      const now = Date.now();
      for (const command of commands) {
        const roomSource = selectRoomSource(command.sourceKey);
        if (roomSource && ["ptz_move", "ptz_zoom", "ptz_stop", "ptz_preset_recall"].includes(command.kind)) continue;
        if (Date.parse(command.expiresAt) <= now) {
          commandResults.push({
            id: command.id,
            status: "expired",
            rejectReason: "Expired before Mac execution.",
          });
          continue;
        }
        const camera = byKey.get(command.sourceKey);
        if (!camera) {
          commandResults.push({
            id: command.id,
            status: "rejected",
            rejectReason: "Unknown sourceKey on Mac.",
          });
          continue;
        }
        if (!externalCommandsAllowed(config) && command.kind !== "ptz_stop") {
          commandResults.push({
            id: command.id,
            status: "rejected",
            rejectReason: "Remote control disabled on Mac.",
          });
          continue;
        }

        let result;
        if (camera.isSimulated || camera.protocol === "simulated") {
          result = applySimCommand(camera, command.kind, command.payload);
        } else if (roomSource) {
          result = roomPtz && roomPtzSource === roomSource
            ? await roomPtz.issue(command)
            : command.kind === "ptz_stop" ? { ok: true } : { ok: false, reason: "Start Live View before moving this camera." };
        } else if (camera.linkStatus === "ndi_pending" || camera.linkStatus === "visca_pending") {
          result = {
            ok: false,
            reason: camera.lastError || "Camera link is pending — not live yet.",
          };
        } else {
          const adapter = createAdapter(camera);
          if (command.kind === "ptz_stop") result = await adapter.stop();
          else result = await adapter.move(command);
        }

        if (!result.ok) {
          commandResults.push({ id: command.id, status: "rejected", rejectReason: result.reason });
          continue;
        }

        if (command.kind === "ptz_move" || command.kind === "ptz_zoom") {
          watchdog.arm(camera.sourceKey);
          // A local pause could have arrived while the adapter was sending the move.
          if (!externalCommandsAllowed(config)) watchdog.stopAll();
        } else if (command.kind === "ptz_stop") {
          watchdog.clear(camera.sourceKey);
        }

        commandResults.push({ id: command.id, status: "completed" });
        await log(`Command ${command.kind} on ${camera.sourceKey} (${camera.title})`);
      }

      if (roomMedia) {
        // Results and signaling ride on the next fetch. The old second RPC
        // fetched commands that the caller discarded and added another round trip.
        await delay(config.pollMs);
        continue;
      }

      // Always push a labeled frame quickly so the browser never sits on 404s.
      // At most one NDI capture per tick — extras get labels (keeps heartbeat alive).
      let ndiCapturesLeft = MAX_NDI_CAPTURES_PER_TICK;
      for (const session of desired.previewSessions ?? []) {
        if (!session.sourceKey) {
          // Camera row may not be queryable yet — retry next tick, do not fail the session.
          continue;
        }
        const camera = byKey.get(session.sourceKey);
        if (!camera) {
          continue;
        }
        if (session.mode === "webrtc" || roomMedia) continue;
        try {
          const allowNdiCapture = ndiCapturesLeft > 0 && camera.linkStatus === "ndi_live";
          if (allowNdiCapture) ndiCapturesLeft -= 1;
          const png = await buildPreviewPng(camera, controlledKeys.includes(camera.sourceKey), {
            allowNdiCapture,
          });
          previewUpdates.push({
            sessionId: session.id,
            status: "active",
            snapshotBase64: png.toString("base64"),
            snapshotContentType: "image/png",
          });
        } catch (error) {
          // Keep the session requested/active — a hard fail made the UI stuck forever.
          try {
            const png = labeledPreviewPng(camera, controlledKeys.includes(camera.sourceKey));
            previewUpdates.push({
              sessionId: session.id,
              status: "active",
              snapshotBase64: png.toString("base64"),
              snapshotContentType: "image/png",
            });
          } catch {
            await log(
              `Preview render failed for ${session.sourceKey}: ${
                error instanceof Error ? error.message : "unknown"
              }`,
            );
          }
        }
      }

      const pendingRoom = [...roomUpdates.values()];
      previewUpdates.push(...pendingRoom);
      // Push command/preview results; heartbeat already confirmed above.
      const followUp = await fetch(`${config.apiBase}/api/agent/v1/cameras/sync`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.token}`,
        },
        body: JSON.stringify({
          ...syncPayloadBase,
          statusDetail: statusDetailForServer,
          cameras: cameras.map(reportCamera),
          commandResults,
          previewUpdates,
        }),
      });
      if (!followUp.ok) {
        roomMedia?.stop();stopRoomPtz();roomUpdates.clear();
        await log(`Follow-up sync failed (${followUp.status}): ${await followUp.text()}`);
      } else {
        for (const update of pendingRoom) if (roomUpdates.get(update.sessionId) === update) roomUpdates.delete(update.sessionId);
        await publishStatus(config, cameras, controlledKeys, true, ndiNote, discoveredNdi);
      }
    } catch (error) {
      roomMedia?.stop();stopRoomPtz();roomUpdates.clear();
      syncFailStreak += 1;
      await log(error instanceof Error ? error.message : "Connector tick failed.");
      for (const camera of cameras) {
        applySimCommand(camera, "ptz_stop", {});
      }
      watchdog.stopAll();
      await publishStatus(config, cameras, [], false, "Connector tick failed", discoveredNdi);
    }
    await delay(config.pollMs);
  }
}

await run();
