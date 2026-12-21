import { useRouter } from "expo-router";
import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { Recording } from "./api";
import { REPLAYS_HREF, replayDetails } from "./replays";
import { colors } from "./theme";

export function ReplaysEntry() {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Watch past shows"
      accessibilityHint="Opens the replay library"
      onPress={() => router.push(REPLAYS_HREF)}
      style={({ pressed }) => [styles.entry, pressed && styles.pressed]}
    >
      <View style={styles.entryIcon} accessible={false}><Text style={styles.entryGlyph}>▶</Text></View>
      <View style={styles.entryText}>
        <Text style={styles.entryTitle}>Watch past shows</Text>
        <Text style={styles.entrySubtitle}>Browse FloBama replays</Text>
      </View>
      <Text accessible={false} style={styles.arrow}>›</Text>
    </Pressable>
  );
}

function ReplayCover({ uri }: { uri: string | null }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.cover} accessible={false} importantForAccessibility="no-hide-descendants">
      {!loaded && <Text style={styles.coverFallback}>FLOBAMA</Text>}
      {uri && !failed && <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover"
        onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setFailed(true); }} />}
      <View style={styles.playIcon}><Text style={styles.playGlyph}>▶</Text></View>
    </View>
  );
}

export function ReplayCard({ recording, onPress }: { recording: Recording; onPress: () => void }) {
  const { date, source, duration } = replayDetails(recording);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[recording.title, source, date, duration].filter(Boolean).join(", ")}
      accessibilityHint="Opens the video"
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={onPress}
    >
      <ReplayCover key={recording.thumbnailUrl ?? "fallback"} uri={recording.thumbnailUrl} />
      <View style={styles.details}>
        <Text style={styles.title}>{recording.title}</Text>
        {source ? <Text style={styles.meta}>{source}</Text> : null}
        {date || duration ? <Text style={styles.meta}>{[date, duration].filter(Boolean).join(" · ")}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  entry: { flexDirection: "row", gap: 12, borderRadius: 16, borderWidth: 1, borderColor: "#534020",
    backgroundColor: "#211a10", minHeight: 72, alignItems: "center", padding: 12 },
  entryIcon: { height: 42, width: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: colors.gold },
  entryGlyph: { color: colors.black, fontSize: 16, paddingLeft: 2 },
  entryText: { flex: 1, minWidth: 0 },
  entryTitle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  entrySubtitle: { color: colors.muted, fontSize: 14, marginTop: 3 },
  arrow: { color: colors.gold, fontSize: 27, paddingHorizontal: 3 },
  card: { overflow: "hidden", borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  cover: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#29211a", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  coverFallback: { position: "absolute", color: "#d6ac6d", fontWeight: "900", fontSize: 24, letterSpacing: 4, top: "24%" },
  playIcon: { marginTop: 34, height: 42, width: 42, backgroundColor: "#14110deb", borderColor: "#aa8652",
    borderWidth: 1, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  playGlyph: { color: colors.gold, fontSize: 16, paddingLeft: 2 },
  details: { gap: 4, padding: 14 },
  title: { color: colors.text, fontSize: 19, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 19 },
  pressed: { opacity: 0.72 },
});
