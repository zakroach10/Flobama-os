/* FloBama local wall player — media from localhost cache; overlays from FloBama APIs.
 * Performance mode: full videos advance on ended/skip — never forced through ad slot timers.
 */

// Keep in sync with resolveLedPlaylistStartedAt in src/lib/screens/led-playlists.ts.
function ledPlaylistIndexAt(items, startedAt, now = Date.now()) {
  if (!items.length) return 0;
  const startMs = startedAt ? Date.parse(startedAt) : now;
  if (!Number.isFinite(startMs)) return 0;
  const cycleSeconds = items.reduce((sum, item) => sum + Math.max(1, item.durationSeconds || 1), 0);
  if (cycleSeconds <= 0) return 0;
  let elapsed = Math.max(0, (now - startMs) / 1000) % cycleSeconds;
  for (let index = 0; index < items.length; index += 1) {
    elapsed -= Math.max(1, items[index].durationSeconds || 1);
    if (elapsed < 0) return index;
  }
  return 0;
}

function ledPlaylistPosition(items, startedAt, now = Date.now()) {
  if (!items.length) return { index: 0, elapsedSeconds: 0, remainingSeconds: 0 };
  const index = ledPlaylistIndexAt(items, startedAt, now);
  const startMs = startedAt ? Date.parse(startedAt) : now;
  const cycleSeconds = items.reduce((sum, item) => sum + Math.max(1, item.durationSeconds || 1), 0);
  let elapsed = 0;
  if (cycleSeconds > 0 && Number.isFinite(startMs)) {
    elapsed = Math.max(0, (now - startMs) / 1000) % cycleSeconds;
  }
  for (let cursor = 0; cursor < index; cursor += 1) {
    elapsed -= Math.max(1, items[cursor].durationSeconds || 1);
  }
  const duration = Math.max(1, items[index]?.durationSeconds || 1);
  const elapsedSeconds = Math.min(duration, Math.max(0, elapsed));
  return { index, elapsedSeconds, remainingSeconds: Math.max(0, duration - elapsedSeconds) };
}

function rebaseLedPlaylistStartedAt(items, index, elapsedSeconds, now = Date.now()) {
  if (!items.length) return new Date(now).toISOString();
  const safeIndex = ((index % items.length) + items.length) % items.length;
  let prefix = 0;
  for (let cursor = 0; cursor < safeIndex; cursor += 1) {
    prefix += Math.max(1, items[cursor].durationSeconds || 1);
  }
  const duration = Math.max(1, items[safeIndex].durationSeconds || 1);
  const elapsed = Math.min(Math.max(0, elapsedSeconds), Math.max(0, duration - 0.05));
  return new Date(now - (prefix + elapsed) * 1000).toISOString();
}

function membershipEqual(left, right) {
  if (left.length !== right.length) return false;
  return left.every(
    (item, index) => item.id === right[index]?.id && (item.durationSeconds || 1) === (right[index]?.durationSeconds || 1),
  );
}

function preserveLedPlaylistStartedAt(previous, previousStartedAt, next, now = Date.now()) {
  if (!previous.length || !next.length) return null;
  const position = ledPlaylistPosition(previous, previousStartedAt, now);
  const currentId = previous[position.index]?.id;
  if (!currentId) return null;
  const nextIndex = next.findIndex((item) => item.id === currentId);
  if (nextIndex < 0) return null;
  return rebaseLedPlaylistStartedAt(next, nextIndex, position.elapsedSeconds, now);
}

function isFreshPlaylistStart(startedAt, now) {
  const startedMs = Date.parse(startedAt);
  if (!Number.isFinite(startedMs)) return false;
  const age = now - startedMs;
  return age >= -2000 && age < 5000;
}

function resolveLedPlaylistStartedAt(previous, previousStartedAt, next, nextStartedAt, now = Date.now()) {
  if (!next.length) return nextStartedAt;
  if (!previous.length || !previousStartedAt) return nextStartedAt;
  if (nextStartedAt && nextStartedAt !== previousStartedAt && isFreshPlaylistStart(nextStartedAt, now)) {
    return nextStartedAt;
  }
  if (membershipEqual(previous, next)) {
    const local = ledPlaylistPosition(previous, previousStartedAt, now);
    const localId = previous[local.index]?.id;
    const serverIndex = nextStartedAt ? ledPlaylistIndexAt(next, nextStartedAt, now) : local.index;
    const serverId = next[serverIndex]?.id;
    if (localId && serverId && localId !== serverId && local.remainingSeconds > 0.25) return previousStartedAt;
    if (localId && localId === serverId) return previousStartedAt;
    return nextStartedAt || previousStartedAt;
  }
  return preserveLedPlaylistStartedAt(previous, previousStartedAt, next, now) || nextStartedAt;
}

// Keep in sync with src/lib/screens/led-timer.ts. Clock is computed locally from
// startedAt + accumulatedPausedMs. The row is not written every second.
function ledTimerElapsedMs(timer, nowMs) {
  if (!timer?.startedAt) return 0;
  const start = Date.parse(timer.startedAt);
  if (!Number.isFinite(start)) return 0;
  const end = timer.pausedAt ? Date.parse(timer.pausedAt) : nowMs;
  if (!Number.isFinite(end)) return 0;
  const paused = Number(timer.accumulatedPausedMs) || 0;
  return Math.max(0, end - start - Math.max(0, paused));
}

function ledTimerDisplayMs(timer, nowMs) {
  const elapsed = ledTimerElapsedMs(timer, nowMs);
  if (timer.mode === "stopwatch") return elapsed;
  return Math.max(0, (Number(timer.durationMs) || 0) - elapsed);
}

function ledTimerFinished(timer, nowMs) {
  if (!timer?.active || timer.mode !== "countdown") return false;
  return ledTimerElapsedMs(timer, nowMs) >= (Number(timer.durationMs) || 0);
}

function ledTimerClockSeconds(timer, nowMs) {
  const ms = ledTimerDisplayMs(timer, nowMs);
  if (timer.mode === "countdown") {
    if (ms <= 0) return 0;
    return Math.ceil(ms / 1000);
  }
  return Math.floor(ms / 1000);
}

// Keep in sync with LED_TIMER_WON_HOLD_MS and LED_TIMER_WON_PHRASE in src/lib/screens/led-timer.ts.
const LED_TIMER_WON_HOLD_MS = 60000;
const LED_TIMER_WON_PHRASE = "won the FloBama Food Challenge";

function isLedTimerWonHold(timer) {
  return (
    Boolean(timer) &&
    timer.active === true &&
    timer.mode === "countdown" &&
    timer.durationMs === LED_TIMER_WON_HOLD_MS &&
    String(timer.label || "").includes(LED_TIMER_WON_PHRASE)
  );
}

function formatLedTimerSeconds(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (value) => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}

let timerSnapshot = null;
let timerSkewMs = 0;

function timerNow() {
  return Date.now() - timerSkewMs;
}

function normalizeTimer(raw) {
  if (!raw || raw.active !== true) return null;
  return {
    active: true,
    mode: raw.mode === "stopwatch" ? "stopwatch" : "countdown",
    label: String(raw.label || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80),
    durationMs: Math.max(0, Math.floor(Number(raw.durationMs) || 0)),
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt : null,
    accumulatedPausedMs: Math.max(0, Math.floor(Number(raw.accumulatedPausedMs) || 0)),
    pausedAt: typeof raw.pausedAt === "string" ? raw.pausedAt : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

function applyTimerPayload(body) {
  if (body && typeof body.serverNow === "string") {
    const server = Date.parse(body.serverNow);
    if (Number.isFinite(server)) timerSkewMs = Date.now() - server;
  }
  const next = normalizeTimer(body && body.timer);
  const prevKey = timerSnapshot ? timerSnapshot.updatedAt || "" : "";
  const nextKey = next ? next.updatedAt || "" : "";
  const changed = prevKey !== nextKey || Boolean(timerSnapshot) !== Boolean(next);
  timerSnapshot = next;
  return changed;
}

function paintTimerClock() {
  const timer = timerSnapshot;
  const card = stage.querySelector("[data-timer]");
  if (!timer || !card || card.dataset.won === "1") return;
  const time = card.querySelector("[data-timer-time]");
  const banner = card.querySelector("[data-timer-banner]");
  const text = formatLedTimerSeconds(ledTimerClockSeconds(timer, timerNow()));
  if (time && time.textContent !== text) time.textContent = text;
  const finished = ledTimerFinished(timer, timerNow());
  card.classList.toggle("is-finished", finished);
  if (banner) banner.style.display = finished ? "block" : "none";
}

function renderTimer() {
  const timer = timerSnapshot;
  if (!timer) return;
  const existing = stage.querySelector("[data-timer]");
  if (existing && existing.dataset.updated === (timer.updatedAt || "")) {
    paintTimerClock();
    return;
  }
  clearStage();
  const card = document.createElement("div");
  const won = isLedTimerWonHold(timer);
  card.dataset.timer = "1";
  card.dataset.updated = timer.updatedAt || "";
  if (won) card.dataset.won = "1";
  card.style.cssText =
    "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:radial-gradient(ellipse at top,#3a241c 0%,#100e0c 68%);color:#f7efe6;padding:4rem;font-family:system-ui,sans-serif";
  if (apiBase) {
    const logo = document.createElement("img");
    logo.src = `${apiBase}/flobama-logo.png?v=2`;
    logo.alt = "FloBama";
    logo.draggable = false;
    logo.style.cssText = "width:min(640px,46vw);height:auto;margin-bottom:2rem;object-fit:contain";
    card.appendChild(logo);
  } else {
    const word = document.createElement("div");
    word.textContent = "FLOBAMA";
    word.style.cssText = "font-weight:800;letter-spacing:0.18em;font-size:2.4rem;margin-bottom:1.5rem";
    card.appendChild(word);
  }
  if (won) {
    const headline = document.createElement("div");
    headline.textContent = "WON";
    headline.style.cssText =
      "font-weight:800;line-height:0.9;letter-spacing:0.04em;text-transform:uppercase;font-size:clamp(8rem,22vw,22rem)";
    card.appendChild(headline);
  }
  if (timer.label) {
    const label = document.createElement("div");
    label.textContent = timer.label;
    label.style.cssText = won
      ? "max-width:90%;margin-top:2rem;font-weight:650;letter-spacing:0.08em;text-transform:uppercase;color:#e8d5c4;font-size:clamp(2.25rem,4.6vw,5rem)"
      : "max-width:90%;font-weight:650;letter-spacing:0.08em;text-transform:uppercase;color:#e8d5c4;font-size:clamp(2.25rem,4.6vw,5rem)";
    card.appendChild(label);
  }
  if (won) {
    stage.appendChild(card);
    return;
  }
  const time = document.createElement("div");
  time.dataset.timerTime = "1";
  time.style.cssText =
    "margin-top:1rem;font-weight:800;line-height:0.9;letter-spacing:-0.03em;font-variant-numeric:tabular-nums;font-size:clamp(8rem,22vw,22rem)";
  card.appendChild(time);
  const banner = document.createElement("div");
  banner.dataset.timerBanner = "1";
  banner.textContent = "TIME'S UP";
  banner.style.cssText =
    "display:none;margin-top:2.5rem;border-radius:999px;background:#d36b4a;color:white;font-weight:800;letter-spacing:0.18em;font-size:clamp(2rem,4vw,4.5rem);padding:0.8rem 2.4rem";
  card.appendChild(banner);
  stage.appendChild(card);
  paintTimerClock();
}

const stage = document.getElementById("stage");
/** null until first /api/playback poll — never assume 1 (venue nonce is often higher). */
let reloadNonce = null;
let mode = "idle";
let playlist = [];
let startedAt = null;
let index = 0;
let apiBase = "";
let trivia = null;
let audience = null;
let heldMedia = null;

/** Performance-mode state (authoritative controls come from /api/playback). */
let performanceItem = null;
let performanceSeekToken = null;
let performanceVideo = null;
let lastProgressPost = 0;
let renderedMediaKey = null;
let adVideoHealth = null;
let refreshing = false;

function mediaKey(item, loop) {
  return item?.url ? JSON.stringify([item.id, item.url, item.mediaKind, loop]) : null;
}

function checkAdVideo(now = performance.now()) {
  const state = adVideoHealth;
  if (!state || !state.video.isConnected || state.video.ended) return;
  const video = state.video;
  if (Math.abs(video.currentTime - state.position) > 0.01) {
    state.position = video.currentTime;
    state.lastProgress = now;
    state.retried = false;
  } else if (!state.retried && now - state.lastProgress >= 10000) {
    // Recover this media element once, not the wall page or the Runner.
    state.retried = true;
    video.load();
    state.position = video.currentTime;
    void video.play().catch(() => {});
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4500) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function clearStage() {
  stage.replaceChildren();
  renderedMediaKey = null;
  adVideoHealth = null;
  performanceVideo = null;
}

function renderBlack() {
  renderHoldCard();
}

function chooseVisibleItem(items, index, held) {
  const current = items?.[index] ?? items?.[0] ?? null;
  if (current?.url) return current;
  const ready = (items || []).find((item) => item?.url);
  if (ready) return ready;
  if (held?.url) return held;
  return null;
}

function renderHoldCard() {
  clearStage();
  const card = document.createElement("div");
  card.dataset.hold = "1";
  card.style.cssText =
    "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:radial-gradient(ellipse at top,#3a241c 0%,#100e0c 70%);color:#f7efe6;font:700 4rem system-ui,sans-serif;letter-spacing:0.14em";
  card.textContent = "FLOBAMA";
  stage.appendChild(card);
}

function parseYoutubeId(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url, "https://youtube.com");
    const host = parsed.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return parsed.pathname.replace(/^\//, "").split("/")[0] || null;
    if (host.endsWith("youtube.com")) {
      if (parsed.searchParams.get("v")) return parsed.searchParams.get("v");
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live" || parts[0] === "v") {
        return parts[1] || null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

let youtubeApiReady = null;
function ensureYoutubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (youtubeApiReady) return youtubeApiReady;
  youtubeApiReady = new Promise((resolve) => {
    const prior = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prior === "function") prior();
      resolve();
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      document.head.appendChild(script);
    }
    if (window.YT && window.YT.Player) resolve();
  });
  return youtubeApiReady;
}

let youtubeReportedSceneId = null;

function reportYoutubeEnded(sceneId) {
  if (!sceneId || youtubeReportedSceneId === sceneId) return;
  youtubeReportedSceneId = sceneId;
  const base = apiBase || "";
  void fetch(`${base}/api/public/v1/screens/led/youtube-ended`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sceneId }),
  }).catch(() => {});
}

function renderYoutube(item) {
  clearStage();
  const videoId = parseYoutubeId(item.url);
  if (!videoId) {
    renderHoldCard();
    return;
  }
  youtubeReportedSceneId = null;
  const mount = document.createElement("div");
  mount.id = `yt-local-${String(item.sceneId || item.id || "x").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}`;
  mount.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
  stage.appendChild(mount);
  void ensureYoutubeApi().then(() => {
    if (!window.YT || !window.YT.Player) return;
    if (!mount.isConnected) return;
    // eslint-disable-next-line no-new
    new window.YT.Player(mount, {
      videoId,
      playerVars: {
        autoplay: 1,
        controls: 0,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        fs: 0,
        iv_load_policy: 3,
      },
      events: {
        onReady(event) {
          try {
            event.target.unMute();
            event.target.playVideo();
          } catch {
            try {
              event.target.mute();
              event.target.playVideo();
            } catch {
              /* ignore */
            }
          }
        },
        onStateChange(event) {
          if (event.data === window.YT.PlayerState.ENDED) {
            reportYoutubeEnded(item.sceneId || item.id);
          }
        },
        onError() {
          reportYoutubeEnded(item.sceneId || item.id);
        },
      },
    });
  });
}

function renderMedia(item, { loop = true } = {}) {
  clearStage();
  if (!item?.url) {
    renderBlack();
    return;
  }
  if (item.mediaKind === "youtube") {
    renderYoutube(item);
    renderedMediaKey = mediaKey(item, loop);
    return;
  }
  renderedMediaKey = mediaKey(item, loop);
  if (item.mediaKind === "video") {
    const video = document.createElement("video");
    video.src = item.url;
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.loop = loop;
    video.preload = "auto";
    stage.appendChild(video);
    adVideoHealth = { video, position: video.currentTime, lastProgress: performance.now(), retried: false };
    void video.play().catch(() => {});
    return;
  }
  const img = document.createElement("img");
  img.src = item.url;
  img.alt = "";
  stage.appendChild(img);
}

function clampVolume(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

/** Apply mute + volume for performance playback (audio on by default). */
function applyPerformanceAudio(video, item) {
  if (!video) return;
  const muted = Boolean(item?.muted);
  const volume = clampVolume(item?.volume);
  video.muted = muted;
  try {
    video.volume = volume;
  } catch {
    /* ignore */
  }
}

function postPerformanceProgress(payload) {
  const now = Date.now();
  if (!payload.ended && !payload.error && now - lastProgressPost < 900) return;
  lastProgressPost = now;
  void fetch("/api/performance/progress", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

function renderPerformance(item) {
  if (!item?.url) {
    renderHoldCard();
    return;
  }

  const sameUrl = performanceVideo && performanceItem?.url === item.url && performanceVideo.isConnected;
  if (sameUrl) {
    applyPerformanceAudio(performanceVideo, item);
    if (item.paused) {
      performanceVideo.pause();
    } else if (performanceVideo.paused) {
      void performanceVideo.play().catch(() => {});
    }
    if (item.seekToken && item.seekToken !== performanceSeekToken) {
      performanceSeekToken = item.seekToken;
      const target = Number(item.positionSeconds) || 0;
      try {
        performanceVideo.currentTime = target;
      } catch {
        /* ignore */
      }
    }
    performanceItem = item;
    return;
  }

  clearStage();
  performanceItem = item;
  performanceSeekToken = item.seekToken || null;
  const video = document.createElement("video");
  video.src = item.url;
  video.autoplay = true;
  applyPerformanceAudio(video, item);
  video.playsInline = true;
  video.loop = false;
  video.preload = "auto";
  video.dataset.performance = "1";

  video.addEventListener("ended", () => {
    postPerformanceProgress({
      queueItemId: item.id,
      recordingId: item.sceneId,
      positionSeconds: video.currentTime || 0,
      durationSeconds: video.duration || item.durationSeconds || null,
      ended: true,
    });
  });
  video.addEventListener("error", () => {
    postPerformanceProgress({
      queueItemId: item.id,
      recordingId: item.sceneId,
      positionSeconds: video.currentTime || 0,
      error: "Video playback error.",
    });
  });
  video.addEventListener("timeupdate", () => {
    postPerformanceProgress({
      queueItemId: item.id,
      recordingId: item.sceneId,
      positionSeconds: video.currentTime || 0,
      durationSeconds: Number.isFinite(video.duration) ? video.duration : item.durationSeconds || null,
      paused: video.paused,
    });
  });

  stage.appendChild(video);
  performanceVideo = video;
  if (item.positionSeconds > 1) {
    const seekTo = Number(item.positionSeconds) || 0;
    video.addEventListener(
      "loadedmetadata",
      () => {
        try {
          video.currentTime = seekTo;
        } catch {
          /* ignore */
        }
      },
      { once: true },
    );
  }
  if (item.paused) {
    video.pause();
  } else {
    void video.play().catch(() => {});
  }
}

function renderPlaylist() {
  const visible = chooseVisibleItem(playlist, index, heldMedia);
  if (!visible?.url) {
    if (stage.querySelector("[data-hold]")) return;
    renderHoldCard();
    return;
  }
  heldMedia = visible;
  renderMedia(visible, { loop: playlist.length <= 1 });
}

function render() {
  if (timerSnapshot?.active) {
    renderTimer();
    return;
  }
  const leavingTimer = Boolean(stage.querySelector("[data-timer]"));
  if (leavingTimer) {
    // Drop the timer card before any early return. heldMedia must not make the
    // next media frame look unchanged and skip drawing.
    clearStage();
    heldMedia = null;
    performanceVideo = null;
  }
  if (mode === "performance") {
    // Performance takes priority over trivia/audience overlays on the local wall player.
    const item = performanceItem || playlist[0] || null;
    renderPerformance(item);
    return;
  }
  if ((trivia || audience?.tool) && !leavingTimer) {
    // Overlay UIs are hosted; show black under OBS scene that still hosts overlays, or keep media.
    // Local player keeps last media; trivia/audience preferably use hosted /display/led during those modes.
    return;
  }
  if (mode === "playlist" && playlist.length) {
    renderPlaylist();
    return;
  }
  const active = chooseVisibleItem(playlist, 0, heldMedia);
  if (active?.url) {
    heldMedia = active;
    renderMedia(active, { loop: true });
    return;
  }
  if (stage.querySelector("[data-hold]")) return;
  renderHoldCard();
}

async function refreshTimer() {
  if (!apiBase) return false;
  try {
    const body = await fetchJson(`${apiBase}/api/public/v1/screens/led/timer`);
    return applyTimerPayload(body);
  } catch {
    return false;
  }
}

async function refreshOverlays() {
  if (!apiBase) return;
  if (mode === "performance") return;
  try {
    const [triviaRes, audienceRes] = await Promise.all([
      fetchJson(`${apiBase}/api/public/v1/trivia/wall`),
      fetchJson(`${apiBase}/api/public/v1/audience/wall`),
    ]);
    trivia = triviaRes.trivia ?? null;
    audience = audienceRes.wall ?? null;
  } catch {
    /* keep */
  }
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const data = await fetchJson("/api/playback");
    if (typeof data.reloadNonce === "number") {
      if (reloadNonce === null) {
        // First observation: adopt without reloading (avoids infinite reload when nonce ≠ 1).
        reloadNonce = data.reloadNonce;
      } else if (data.reloadNonce !== reloadNonce && data.mode !== "performance") {
        // Do not reload mid-performance on routine nonce flaps from ads.
        reloadNonce = data.reloadNonce;
        window.location.reload();
        return;
      } else if (data.reloadNonce !== reloadNonce) {
        reloadNonce = data.reloadNonce;
      }
    }
    apiBase = data.apiBase || apiBase;
    const nextMode = data.mode || "idle";

    if (nextMode === "performance") {
      const item = (data.items && data.items[0]) || null;
      const changed =
        mode !== "performance" ||
        !performanceItem ||
        performanceItem.id !== item?.id ||
        performanceItem.url !== item?.url ||
        performanceItem.muted !== item?.muted ||
        performanceItem.volume !== item?.volume ||
        performanceItem.paused !== item?.paused ||
        performanceItem.seekToken !== item?.seekToken;
      mode = "performance";
      playlist = data.items || [];
      performanceItem = item;
      startedAt = data.startedAt || null;
      const timerChanged = await refreshTimer();
      if (timerSnapshot?.active) {
        render();
        return;
      }
      if (changed || timerChanged || stage.querySelector("[data-timer]")) render();
      return;
    }

    // Leaving performance mode: clear performance video so ads can take over cleanly.
    if (mode === "performance" && nextMode !== "performance") {
      performanceItem = null;
      performanceSeekToken = null;
      performanceVideo = null;
    }

    const nextPlaylist = data.playlist || data.items || [];
    const nextStartedAt = data.startedAt || null;

    const resolvedStartedAt =
      nextMode === "playlist" && mode === "playlist"
        ? resolveLedPlaylistStartedAt(playlist, startedAt, nextPlaylist, nextStartedAt)
        : nextStartedAt;

    mode = nextMode;
    playlist = nextPlaylist;
    startedAt = nextMode === "playlist" ? resolvedStartedAt : nextStartedAt;
    if (nextMode === "playlist") {
      index = ledPlaylistIndexAt(playlist, startedAt);
    } else {
      index = 0;
    }

    const visibleAfter = chooseVisibleItem(playlist, mode === "playlist" ? index : 0, heldMedia);
    if (visibleAfter?.url) heldMedia = visibleAfter;
    const desiredKey = mediaKey(visibleAfter, nextMode !== "playlist" || playlist.length <= 1);
    // The poll may cross the boundary before the timer tick. Compare to the
    // actual rendered frame, not the in-memory index the poll just advanced.
    if (!timerSnapshot?.active && (desiredKey !== renderedMediaKey || (!desiredKey && !stage.firstChild))) {
      render();
    }
    await refreshOverlays();
    const timerChanged = await refreshTimer();
    if (timerSnapshot?.active) {
      if (timerChanged || !stage.querySelector("[data-timer]")) render();
      return;
    }
    if (timerChanged || stage.querySelector("[data-timer]")) render();
  } catch {
    /* keep current frame */
  } finally {
    refreshing = false;
  }
}

setInterval(() => {
  // Ad rotation only — never advance performances or a timer takeover on this tick.
  if (timerSnapshot?.active || mode === "performance") return;
  if (!trivia && !audience?.tool) checkAdVideo();
  if (mode === "playlist" && playlist.length && !trivia && !audience?.tool) {
    const next = ledPlaylistIndexAt(playlist, startedAt);
    if (next !== index) {
      index = next;
      render();
    }
  }
}, 250);

void refresh();
setInterval(() => void refresh(), 1000);
setInterval(paintTimerClock, 100);
