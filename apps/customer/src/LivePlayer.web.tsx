import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { colors } from "./theme";
import type { VideoPlayerProps } from "./video-player-props";

export function LivePlayer({ uri, poster, onPlaybackReady, onPlaybackError }: VideoPlayerProps) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let destroyed = false;
    let hls: { destroy: () => void } | null = null;
    // Safari can play Mux HLS itself. Keep the existing Live player path intact.
    if (onPlaybackError && video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = uri;
      return;
    }
    void import("hls.js").then(({ default: Hls }) => {
      if (destroyed || !ref.current) return;
      if (Hls.isSupported()) {
        const instance = new Hls({ enableWorker: false });
        if (onPlaybackError) instance.on(Hls.Events.ERROR, (_event, detail) => {
          if (detail.fatal && !destroyed) onPlaybackError();
        });
        instance.loadSource(uri);
        instance.attachMedia(ref.current);
        hls = instance;
        return;
      }
      ref.current.src = uri;
    }).catch(() => {
      if (!destroyed) onPlaybackError?.();
    });
    return () => {
      destroyed = true;
      hls?.destroy();
    };
  }, [uri, onPlaybackError]);

  return (
    <View style={styles.frame}>
      <video
        ref={ref}
        controls
        playsInline
        poster={poster}
        onCanPlay={onPlaybackReady}
        onError={onPlaybackError}
        style={{ width: "100%", height: "100%", backgroundColor: "#000", objectFit: "contain" }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: "100%", aspectRatio: 16 / 9, backgroundColor: colors.black, borderRadius: 16, overflow: "hidden" },
});
