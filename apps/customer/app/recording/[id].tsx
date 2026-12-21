import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { api, CustomerApiError, type Recording } from "../../src/api";
import { LivePlayer } from "../../src/LivePlayer";
import { REPLAYS_HREF, replayDetails } from "../../src/replays";
import { colors } from "../../src/theme";
import { Card, GoldButton, Muted, Screen, Title } from "../../src/ui";
import { useReplayRequest } from "../../src/useReplayRequest";

function ReplayVideo({ recording }: { recording: Recording }) {
  const [attempt, setAttempt] = useState(0);
  const [playback, setPlayback] = useState<"loading" | "ready" | "error">("loading");
  const onReady = useCallback(() => setPlayback((current) => current === "error" ? current : "ready"), []);
  const onError = useCallback(() => setPlayback("error"), []);
  if (playback === "error") {
    return (
      <Card>
        <Title>Video didn’t load</Title>
        <Muted>Check your connection and try playing it again.</Muted>
        <GoldButton label="Retry video" onPress={() => { setPlayback("loading"); setAttempt((last) => last + 1); }} />
      </Card>
    );
  }
  return (
    <>
      <LivePlayer key={attempt} uri={recording.playbackUrl} poster={recording.thumbnailUrl ?? undefined}
        onPlaybackReady={onReady} onPlaybackError={onError} />
      {playback === "loading" && (
        <View style={styles.loading} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.gold} />
          <Muted>Getting the video ready…</Muted>
        </View>
      )}
    </>
  );
}

export default function RecordingScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  const load = useCallback(async (signal: AbortSignal) => {
    if (!id || id.length > 100) throw new CustomerApiError("Recording not found.", 404);
    const result = await api.recording(id, signal);
    if (result.recording?.id !== id || !result.recording.playbackUrl) throw new CustomerApiError("Recording not found.", 404);
    return result;
  }, [id]);
  const { request, refresh } = useReplayRequest(load, id);
  const recording = request.status === "ready" ? request.value.recording : null;
  const info = recording ? replayDetails(recording) : null;

  return (
    <Screen>
      {request.status === "loading" && (
        <View style={styles.loading} accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.gold} />
          <Muted>Loading replay…</Muted>
        </View>
      )}
      {request.status === "error" && (
        <Card>
          <Title>{request.missing ? "Replay unavailable" : "Replay didn’t load"}</Title>
          <Muted>{request.missing ? "This performance isn’t available to watch right now." : "Check your connection and give it another try."}</Muted>
          {!request.missing && <GoldButton label="Try again" onPress={refresh} />}
        </Card>
      )}
      {recording && info && (
        <>
          <Title>{recording.title}</Title>
          {request.status === "ready" && request.value.sample && <Muted>Sample video, not a FloBama performance.</Muted>}
          {info.source ? <Muted>{info.source}</Muted> : null}
          {info.date || info.duration ? <Muted>{[info.date, info.duration].filter(Boolean).join(" · ")}</Muted> : null}
          <ReplayVideo key={recording.id} recording={recording} />
          {recording.description ? <Muted>{recording.description}</Muted> : null}
        </>
      )}
      <GoldButton label="Browse all replays" onPress={() => router.dismissTo(REPLAYS_HREF)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32 },
});
