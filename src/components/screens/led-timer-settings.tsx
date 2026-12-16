"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveLedWallTimerSceneAction } from "@/actions/led-wall";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LedTimerSettings({
  timerUrl,
  timerObsSceneName,
  returnObsSceneName,
  mediaObsSceneName,
  reportedScenes,
}: {
  timerUrl: string;
  timerObsSceneName: string;
  returnObsSceneName: string;
  mediaObsSceneName: string;
  reportedScenes: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [scene, setScene] = useState(timerObsSceneName);
  const [returnScene, setReturnScene] = useState(returnObsSceneName || mediaObsSceneName);
  const choices = reportedScenes.includes(scene) || !scene ? reportedScenes : [scene, ...reportedScenes];
  const returnChoices = Array.from(
    new Set([mediaObsSceneName, returnScene, ...reportedScenes].filter((name) => name.length > 0)),
  );

  function copy() {
    void navigator.clipboard.writeText(timerUrl).then(
      () => toast.success("Timer link copied."),
      () => toast.error("Could not copy. Select the link and copy it manually."),
    );
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <div>
        <h2 className="text-lg font-semibold">Timer</h2>
        <p className="text-sm text-muted-foreground">
          Copy this page into a new OBS Browser Source at 1920×1080. Put that source in its own OBS scene, then
          choose that scene below. Starting a timer switches the wall to it. Stopping switches back.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input readOnly value={timerUrl} aria-label="Timer website" className="font-mono text-xs" />
        <Button type="button" variant="outline" onClick={copy}>
          Copy link
        </Button>
      </div>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await saveLedWallTimerSceneAction({
              timerObsSceneName: scene,
              returnObsSceneName: returnScene,
            });
            if (!result.ok) {
              toast.error(result.message);
              return;
            }
            toast.success(result.message);
            router.refresh();
          });
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="timer-obs-scene">OBS scene for the timer</Label>
          {choices.length > 0 ? (
            <select
              id="timer-obs-scene"
              className="h-11 min-h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
              value={scene}
              onChange={(event) => setScene(event.target.value)}
            >
              <option value="">Do not switch OBS</option>
              {choices.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : (
            <Input
              id="timer-obs-scene"
              value={scene}
              onChange={(event) => setScene(event.target.value)}
              placeholder="Exact OBS scene name"
            />
          )}
          <p className="text-sm text-muted-foreground">
            Use a different scene from the Local Runner browser source. Starting a timer switches OBS here within a
            couple of seconds. Pausing stays here. A performance keeps the current scene.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="timer-return-scene">Return to scene</Label>
          {returnChoices.length > 0 ? (
            <select
              id="timer-return-scene"
              className="h-11 min-h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
              value={returnScene}
              onChange={(event) => setReturnScene(event.target.value)}
            >
              {returnChoices.map((name) => (
                <option key={name} value={name}>
                  {name === mediaObsSceneName ? `${name} (Local Runner)` : name}
                </option>
              ))}
            </select>
          ) : (
            <Input
              id="timer-return-scene"
              value={returnScene}
              onChange={(event) => setReturnScene(event.target.value)}
              placeholder="Local Runner OBS scene"
            />
          )}
          <p className="text-sm text-muted-foreground">
            When the timer stops, OBS goes back to the scene it was on just before the timer. If the runner did not
            see that scene, it uses this one. The default is the media scene that holds http://127.0.0.1:4173/wall.
          </p>
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save timer scenes"}
        </Button>
      </form>
    </section>
  );
}
