"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  activateLedWallSceneAction,
  createLedObsSceneAction,
  deleteLedWallSceneAction,
  ensureLedTriviaSceneAction,
  issueLedWallAgentTokenAction,
  reorderLedWallScenesAction,
  saveLedWallMediaSceneAction,
  updateLedWallSceneAction,
} from "@/actions/led-wall";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PublicSupabaseEnv } from "@/lib/env";
import type { LedWallAgentSnapshot, LedWallSceneRow } from "@/lib/queries/led-wall";
import { houseLedScenes } from "@/lib/screens/artist-led";
import { agentStatusCopy, ledSceneDetail } from "@/lib/screens/led-wall";
import { uploadLedMediaFromBrowser } from "@/lib/screens/led-upload";
import { MAX_SCREEN_AD_BYTES } from "@/lib/screens/upload";
import { ObsClientDownload } from "@/components/screens/obs-client-download";
import { LocalRunnerDownload } from "@/components/screens/local-runner-download";
import { useWallObsVisibility } from "@/components/screens/wall-obs-visibility";
import { LedTimerSettings } from "@/components/screens/led-timer-settings";

export function LedWallPanel({
  scenes,
  activeSceneId,
  agent,
  canConfigure,
  mediaObsSceneName,
  tokenIssuedAt,
  venueId,
  displayUrl,
  timerUrl,
  timerObsSceneName = "",
  timerReturnObsSceneName = "",
  supabaseEnv,
  view = "live",
}: {
  scenes: LedWallSceneRow[];
  activeSceneId: string | null;
  agent: LedWallAgentSnapshot;
  canConfigure: boolean;
  mediaObsSceneName: string;
  tokenIssuedAt: string | null;
  venueId: string;
  displayUrl: string;
  timerUrl: string;
  timerObsSceneName?: string;
  timerReturnObsSceneName?: string;
  supabaseEnv: PublicSupabaseEnv | null;
  view?: "live" | "scenes" | "setup";
}) {
  // Artist logos/loops live on artist profiles — keep this list to house scenes only.
  const showObs = useWallObsVisibility();
  const allHouseScenes = houseLedScenes(scenes);
  const hasHiddenScenes = !showObs && allHouseScenes.some(s=>s.kind==="obs");
  const houseScenes = allHouseScenes.filter(scene=>scene.kind!=="trivia" && (showObs || scene.kind!=="obs"));
  const managing = canConfigure && view === "scenes";
  const [filter, setFilter] = useState("");
  const ready = houseScenes.filter((scene) => scene.enabled);
  const visible = managing ? houseScenes : ready.filter((scene) => scene.title.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className="min-w-0 space-y-4">
      {view !== "setup" && <section className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:space-y-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{managing ? "House scene settings" : "House scenes"}</h2>
            <p className="text-sm text-muted-foreground">
              {managing ? "Rename, reorder, and enable house scenes. Artist visuals are managed on each artist profile." : "Choose an enabled house scene. Go to Schedule & playlists for artist visuals and ad rotation."}
            </p>
          </div>
        </div>
        {!managing && ready.length > 7 && (
          <Input type="search" className="min-h-11 w-full min-w-0 text-base sm:text-sm" aria-label="Find a house scene" placeholder="Find a house scene" value={filter} onChange={(event) => setFilter(event.target.value)} />
        )}
        {managing && hasHiddenScenes && <p className="text-xs text-muted-foreground">Some cues are hidden. Show all tools to reorder scenes.</p>}
        {visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {managing ? "No scenes yet. Add one below." : ready.length ? "No scenes match your search." : "No scenes are ready yet."}
          </p>
        ) : (
          <ul className={managing ? "space-y-3" : "divide-y"}>
            {visible.map((scene) => (
              <SceneRow
                key={scene.id}
                scene={scene}
                active={scene.id === activeSceneId}
                canConfigure={managing}
                allowActivate={!managing}
                scenes={allHouseScenes}
                canReorder={!hasHiddenScenes}
              />
            ))}
          </ul>
        )}
      </section>}
      {canConfigure && view !== "live" ? (
        <AdminLedWall
          agent={agent}
          showObs={showObs}
          mediaObsSceneName={mediaObsSceneName}
          tokenIssuedAt={tokenIssuedAt}
          venueId={venueId}
          displayUrl={displayUrl}
          timerUrl={timerUrl}
          timerObsSceneName={timerObsSceneName}
          timerReturnObsSceneName={timerReturnObsSceneName}
          supabaseEnv={supabaseEnv}
          view={view}
        />
      ) : null}
    </div>
  );
}

export function TriviaWallScenePanel({ scenes }: { scenes: LedWallSceneRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const ordered = houseLedScenes(scenes);
  const trivia = ordered.filter((scene) => scene.kind === "trivia");

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-label="Trivia display setup">
      <h2 className="text-lg font-semibold">Trivia display setup</h2>
      {trivia.length ? <ul className="space-y-2">
        {trivia.map((scene) => <SceneRow key={scene.id} scene={scene} active={false} canConfigure allowActivate={false} scenes={ordered} />)}
      </ul> : (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await ensureLedTriviaSceneAction();
              if (!result.ok) toast.error(result.message);
              else {
                toast.success(result.message);
                router.refresh();
              }
            });
          }}
        >
          {pending ? "Adding…" : "Add Shoals Trivia"}
        </Button>
      )}
    </section>
  );
}

function SceneRow({
  scene,
  active,
  canConfigure,
  allowActivate,
  scenes,
  canReorder = true,
}: {
  scene: LedWallSceneRow;
  active: boolean;
  canConfigure: boolean;
  allowActivate: boolean;
  scenes: LedWallSceneRow[];
  canReorder?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState(scene.title);
  const detail = ledSceneDetail(scene);
  const isTrivia = scene.kind === "trivia";
  const isAudience = scene.kind === "audience";

  function run(action: () => Promise<{ ok: boolean; message: string }>) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) toast.error(result.message);
      else {
        toast.success(result.message);
        router.refresh();
      }
    });
  }

  return (
    <li
      className={`min-w-0 space-y-3 ${canConfigure ? "rounded-lg border p-4" : "py-3"} ${
        isTrivia
          ? "border-[#d36b4a]/40 bg-[#d36b4a]/5"
          : isAudience
            ? "border-amber-500/40 bg-amber-500/5"
            : ""
      }`}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-2 min-[375px]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-1 wrap-anywhere">
          <p className="font-medium">
            {scene.title}
            {isTrivia ? <span className="ml-2 text-xs font-semibold text-[#d36b4a]">Trivia</span> : null}
            {isAudience ? <span className="ml-2 text-xs font-semibold text-amber-700">Audience</span> : null}
            {!scene.enabled ? <span className="ml-2 text-xs text-muted-foreground">Disabled</span> : null}
            {active ? <span className="ml-2 text-xs text-muted-foreground">Selected</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">{detail}</p>
        </div>
        {allowActivate && <Button
          type="button"
          className="min-h-11 max-w-full justify-self-start whitespace-normal min-[375px]:justify-self-end"
          disabled={pending || !scene.enabled || active}
          onClick={() => run(() => activateLedWallSceneAction({ sceneId: scene.id }))}
        >
          {active
            ? "Active"
            : pending
              ? "Starting…"
              : isTrivia
                ? "Start trivia"
                : isAudience
                  ? "Start audience"
                  : "Set on wall"}
        </Button>}
      </div>
      {canConfigure ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1 space-y-2">
            <Label htmlFor={`scene-title-${scene.id}`}>Title</Label>
            <Input id={`scene-title-${scene.id}`} value={title} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => run(() => updateLedWallSceneAction({ id: scene.id, title, enabled: scene.enabled }))}
          >
            Rename
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => run(() => updateLedWallSceneAction({ id: scene.id, title: scene.title, enabled: !scene.enabled }))}
          >
            {scene.enabled ? "Disable" : "Enable"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending || !canReorder || scenes[0]?.id === scene.id}
            onClick={() => run(() => reorderLedWallScenesAction({ ids: moveScene(scenes, scene.id, -1) }))}
          >
            Up
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending || !canReorder || scenes[scenes.length - 1]?.id === scene.id}
            onClick={() => run(() => reorderLedWallScenesAction({ ids: moveScene(scenes, scene.id, 1) }))}
          >
            Down
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => run(() => deleteLedWallSceneAction(scene.id))}
          >
            Delete
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function AdminLedWall({
  agent,
  showObs,
  mediaObsSceneName,
  tokenIssuedAt,
  venueId,
  displayUrl,
  timerUrl,
  timerObsSceneName,
  timerReturnObsSceneName,
  supabaseEnv,
  view,
}: {
  agent: LedWallAgentSnapshot;
  showObs: boolean;
  mediaObsSceneName: string;
  tokenIssuedAt: string | null;
  venueId: string;
  displayUrl: string;
  timerUrl: string;
  timerObsSceneName: string;
  timerReturnObsSceneName: string;
  supabaseEnv: PublicSupabaseEnv | null;
  view: "scenes" | "setup";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [obsTitle, setObsTitle] = useState("");
  const [obsName, setObsName] = useState("");
  const [mediaTitle, setMediaTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [browserScene, setBrowserScene] = useState(mediaObsSceneName);
  const [token, setToken] = useState<string | null>(null);
  const reported = agent.obsScenes;

  return (
    <>
      {view === "scenes" && <>
      {showObs && <section className="space-y-4 rounded-xl border bg-card p-5">
        <div>
          <h2 className="text-lg font-semibold">Add an OBS scene</h2>
          <p className="text-sm text-muted-foreground">
            Pick a scene the booth client reported from OBS, or type the exact scene name.
          </p>
        </div>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await createLedObsSceneAction({ title: obsTitle, obsSceneName: obsName });
              if (!result.ok) {
                toast.error(result.message);
                return;
              }
              toast.success(result.message);
              setObsTitle("");
              setObsName("");
              router.refresh();
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="obs-scene-title">Title</Label>
            <Input id="obs-scene-title" value={obsTitle} onChange={(event) => setObsTitle(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="obs-scene-name">OBS scene</Label>
            {reported.length > 0 ? (
              <select
                id="obs-scene-name"
                className="h-11 min-h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
                value={obsName}
                onChange={(event) => setObsName(event.target.value)}
              >
                <option value="">Select a scene</option>
                {reported.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id="obs-scene-name"
                value={obsName}
                onChange={(event) => setObsName(event.target.value)}
                placeholder="Exact OBS scene name"
              />
            )}
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Add OBS scene"}
          </Button>
        </form>
      </section>}

      <section className="space-y-4 rounded-xl border bg-card p-5">
        <div>
          <h2 className="text-lg font-semibold">Upload a loop or still</h2>
          <p className="text-sm text-muted-foreground">
            MP4 files loop and PNG files stay on screen.
          </p>
        </div>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!file) {
              toast.error("Choose an MP4 or PNG.");
              return;
            }
            startTransition(async () => {
              const result = await uploadLedMediaFromBrowser({
                file,
                venueId,
                title: mediaTitle,
                supabaseEnv,
              });
              if (!result.ok) {
                toast.error(result.message);
                return;
              }
              toast.success(result.message);
              setMediaTitle("");
              setFile(null);
              setFileKey((value) => value + 1);
              router.refresh();
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="led-media-title">Title</Label>
            <Input id="led-media-title" value={mediaTitle} onChange={(event) => setMediaTitle(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="led-media-file">MP4 or PNG</Label>
            <input
              key={fileKey}
              id="led-media-file"
              type="file"
              accept="video/mp4,image/png,.mp4,.png"
              className="block w-full text-sm"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <p className="text-xs text-muted-foreground">50 MB max ({Math.round(MAX_SCREEN_AD_BYTES / (1024 * 1024))} MB).</p>
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Uploading…" : "Upload scene"}
          </Button>
        </form>
      </section>

      </>}
      {view === "setup" && !showObs && (
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Local playback</h2>
          <p className="text-sm text-muted-foreground">Use Local Runner for cached playback on the wall Mac.</p>
          <LocalRunnerDownload />
        </section>
      )}
      {view === "setup" && showObs && <LedTimerSettings
        timerUrl={timerUrl}
        timerObsSceneName={timerObsSceneName}
        returnObsSceneName={timerReturnObsSceneName}
        mediaObsSceneName={mediaObsSceneName}
        reportedScenes={agent.obsScenes}
      />}

      {view === "setup" && showObs ? (
        <section className="space-y-4 rounded-xl border bg-card p-5">
          <div>
            <h2 className="text-lg font-semibold">OBS setup</h2>
            <p className="text-sm text-muted-foreground">{agentStatusCopy(agent)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <LocalRunnerDownload />
            <ObsClientDownload />
          </div>
          <p className="text-sm text-muted-foreground">
            Prefer <span className="font-medium text-foreground">Local Runner</span> for cached playback at{" "}
            <code className="text-xs">http://127.0.0.1:4173/wall</code>. After cutover, turn off hosted public LED
            under <span className="font-medium text-foreground">Display devices</span> so old{" "}
            <code className="text-xs">/display/led</code> Browser Sources stop streaming. The older OBS client only
            cuts scenes and still uses the hosted URL for media.
          </p>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              startTransition(async () => {
                const result = await saveLedWallMediaSceneAction({ mediaObsSceneName: browserScene });
                if (!result.ok) toast.error(result.message);
                else {
                  toast.success(result.message);
                  router.refresh();
                }
              });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="media-browser-scene">OBS scene for uploaded media</Label>
              {reported.length > 0 || browserScene ? (
                <select
                  id="media-browser-scene"
                  className="h-11 min-h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
                  value={browserScene}
                  onChange={(event) => setBrowserScene(event.target.value)}
                >
                  <option value="">Select the browser-source scene</option>
                  {browserScene && !reported.includes(browserScene) ? (
                    <option value={browserScene}>{browserScene}</option>
                  ) : null}
                  {reported.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  id="media-browser-scene"
                  value={browserScene}
                  onChange={(event) => setBrowserScene(event.target.value)}
                  placeholder="OBS scene with the /display/led browser source"
                />
              )}
              <p className="text-sm text-muted-foreground">
                In that OBS scene, add a Browser Source pointed at {displayUrl}. Uploaded media plays here.
              </p>
            </div>
            <Button type="submit" variant="outline" disabled={pending}>
              Save media scene
            </Button>
          </form>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {tokenIssuedAt ? "A booth token is already issued. Issuing another replaces it." : "No booth token yet."}{" "}
              Open the Mac app and paste the token. Leave its window running next to OBS.
            </p>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                startTransition(async () => {
                  const result = await issueLedWallAgentTokenAction();
                  if (!result.ok || !result.token) {
                    toast.error(result.message);
                    return;
                  }
                  setToken(result.token);
                  toast.success(result.message);
                  router.refresh();
                });
              }}
            >
              {tokenIssuedAt ? "Replace booth token" : "Create booth token"}
            </Button>
            {token ? (
              <div className="space-y-2">
                <Label htmlFor="booth-token">Booth token</Label>
                <Input id="booth-token" readOnly value={token} />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard.writeText(token);
                    toast.success("Copied booth token");
                  }}
                >
                  Copy token
                </Button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

function moveScene(scenes: LedWallSceneRow[], id: string, direction: -1 | 1) {
  const ids = scenes.map((scene) => scene.id);
  const index = ids.indexOf(id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= ids.length) return ids;
  const copy = [...ids];
  const [item] = copy.splice(index, 1);
  copy.splice(next, 0, item);
  return copy;
}
