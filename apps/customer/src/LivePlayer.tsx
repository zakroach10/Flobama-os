import { useVideoPlayer, VideoView } from "expo-video";
import { useEvent } from "expo";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { colors } from "./theme";
import type { VideoPlayerProps } from "./video-player-props";

export function LivePlayer({ uri, onPlaybackReady, onPlaybackError }: VideoPlayerProps) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  useEffect(() => {
    if (status === "readyToPlay") onPlaybackReady?.();
    if (status === "error") onPlaybackError?.();
  }, [status, onPlaybackReady, onPlaybackError]);
  return (
    <View style={styles.frame}>
      <VideoView player={player} style={styles.video} nativeControls contentFit="contain" />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: "100%", aspectRatio: 16 / 9, backgroundColor: colors.black, borderRadius: 16, overflow: "hidden" },
  video: { width: "100%", height: "100%" },
});
