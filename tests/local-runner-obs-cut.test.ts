import { describe, expect, it } from "vitest";
import { nextObsCut } from "../clients/local-runner/lib/obs-cut.mjs";
import { resolveTimerReturnObsScene } from "@/lib/screens/led-wall";

describe("timer OBS switch back", () => {
  it("remembers the program scene and cuts back to it when the timer stops", () => {
    const into = nextObsCut({
      timerActive: true,
      wasTimerActive: false,
      programScene: "Local Runner",
      sceneBeforeTimer: null,
      desiredObsScene: "Timer",
      timerObsScene: "Timer",
      returnObsScene: "Local Runner",
      performanceMode: false,
    });
    expect(into.scene).toBe("Timer");
    expect(into.sceneBeforeTimer).toBe("Local Runner");

    const back = nextObsCut({
      timerActive: false,
      wasTimerActive: true,
      programScene: "Timer",
      sceneBeforeTimer: into.sceneBeforeTimer,
      desiredObsScene: null,
      timerObsScene: null,
      returnObsScene: "Local Runner",
      performanceMode: false,
    });
    expect(back.scene).toBe("Local Runner");
    expect(back.wasTimerActive).toBe(false);
  });

  it("uses the return scene when the previous program scene was never seen", () => {
    const back = nextObsCut({
      timerActive: false,
      wasTimerActive: true,
      programScene: "Timer",
      sceneBeforeTimer: null,
      desiredObsScene: null,
      timerObsScene: null,
      returnObsScene: "Local Runner",
      performanceMode: false,
    });
    expect(back.scene).toBe("Local Runner");
  });

  it("does not cut during performance mode", () => {
    const cut = nextObsCut({
      timerActive: false,
      wasTimerActive: true,
      programScene: "Timer",
      sceneBeforeTimer: "Local Runner",
      desiredObsScene: null,
      timerObsScene: null,
      returnObsScene: "Local Runner",
      performanceMode: true,
    });
    expect(cut.scene).toBeNull();
    expect(cut.wasTimerActive).toBe(true);
    expect(cut.sceneBeforeTimer).toBe("Local Runner");
  });
});

describe("timer return scene fallback", () => {
  it("uses the media scene when the wall is idle and no return scene is saved", () => {
    expect(
      resolveTimerReturnObsScene({
        activeScene: null,
        mediaObsSceneName: " Local Runner ",
      }),
    ).toBe("Local Runner");
  });

  it("uses the explicit return scene ahead of the media scene", () => {
    expect(
      resolveTimerReturnObsScene({
        activeScene: null,
        mediaObsSceneName: "Local Runner",
        returnObsSceneName: "House",
      }),
    ).toBe("House");
  });

  it("uses the programmed OBS scene when one is active and no return scene is saved", () => {
    expect(
      resolveTimerReturnObsScene({
        activeScene: { id: "1", kind: "obs", enabled: true, obsSceneName: "Band" },
        mediaObsSceneName: "Local Runner",
      }),
    ).toBe("Band");
  });
});
