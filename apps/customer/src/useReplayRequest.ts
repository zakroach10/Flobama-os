import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { CustomerApiError } from "./api";

export type ReplayRequest<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "error"; missing: boolean };

/** Reload on entry and cancel when leaving so old requests cannot repaint a new show. */
export function useReplayRequest<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; request: ReplayRequest<T> }>(
    () => ({ key, request: { status: "loading" } }),
  );
  const refresh = useCallback(() => setAttempt((last) => last + 1), []);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    let active = true;
    setSnapshot({ key, request: { status: "loading" } });
    void load(controller.signal).then((value) => {
      if (active) setSnapshot({ key, request: { status: "ready", value } });
    }).catch((error: unknown) => {
      if (active) setSnapshot({ key, request: { status: "error", missing: error instanceof CustomerApiError && error.status === 404 } });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [load, key, attempt]));
  const request: ReplayRequest<T> = snapshot.key === key ? snapshot.request : { status: "loading" };
  return { request, refresh };
}
