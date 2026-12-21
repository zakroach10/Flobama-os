import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../src/api";
import { ReplayCard } from "../src/ReplayCard";
import { browseReplays } from "../src/replays";
import { colors } from "../src/theme";
import { Card, GoldButton, Muted, SectionTitle, Title } from "../src/ui";
import { useReplayRequest } from "../src/useReplayRequest";

async function loadReplays(signal: AbortSignal) {
  const result = await api.recordings(signal);
  if (!Array.isArray(result.recordings)) throw new Error("Could not load the replay library.");
  return result;
}

export default function ReplaysScreen() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const { request, refresh } = useReplayRequest(loadReplays, "recordings");
  const catalog = request.status === "ready" ? request.value : null;
  const recordings = useMemo(() => catalog ? browseReplays(catalog.recordings, query) : [], [catalog, query]);
  const hasReplays = Boolean(catalog?.recordings.some((recording) => recording.playbackUrl));

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <FlatList
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={recordings}
        keyExtractor={(recording) => recording.id}
        refreshing={request.status === "loading"}
        onRefresh={refresh}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => <ReplayCard recording={item} onPress={() => router.push({
          pathname: "/recording/[id]", params: { id: item.id },
        })} />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <SectionTitle>From the FloBama stage</SectionTitle>
            <Text accessibilityRole="header" style={styles.heading}>Past performances</Text>
            <Muted>Catch a show you missed or watch a favorite again.</Muted>
            {catalog?.sample ? <Text style={styles.sample}>Preview catalog · Sample video, not a FloBama performance</Text> : null}
            {hasReplays && (
              <View style={styles.search}>
                <TextInput
                  accessibilityLabel="Search replays"
                  value={query}
                  placeholder="Find a band or show"
                  placeholderTextColor={colors.muted}
                  onChangeText={setQuery}
                  autoCorrect={false}
                  maxLength={100}
                  style={styles.input}
                />
                {query.length > 0 && (
                  <Pressable accessibilityRole="button" accessibilityLabel="Clear search" style={styles.clear} onPress={() => setQuery("")}>
                    <Text style={styles.clearText}>×</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        }
        ListEmptyComponent={request.status === "loading" ? (
          <View style={styles.loading} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.gold} />
            <Muted>Loading replays…</Muted>
          </View>
        ) : request.status === "error" ? (
          <Card>
            <Title>Replays didn’t load</Title>
            <Muted>Check your connection and give it another try.</Muted>
            <GoldButton label="Try again" onPress={refresh} />
          </Card>
        ) : hasReplays && query.trim() ? (
          <Card>
            <Title>No matching replays</Title>
            <Muted>Try a different band or show name.</Muted>
          </Card>
        ) : (
          <Card>
            <Title>No replays yet</Title>
            <Muted>When a past performance is available to watch, it’ll be here.</Muted>
          </Card>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  list: { padding: 20, paddingBottom: 30 },
  separator: { height: 14 },
  header: { gap: 8, paddingBottom: 16 },
  heading: { color: colors.text, fontSize: 29, fontWeight: "900" },
  search: { flexDirection: "row", alignItems: "center", marginTop: 4, borderColor: colors.line,
    borderWidth: 1, borderRadius: 13, backgroundColor: colors.card, minHeight: 48 },
  input: { flex: 1, minWidth: 0, minHeight: 48, color: colors.text, fontSize: 16, paddingHorizontal: 13 },
  clear: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  clearText: { color: colors.gold, fontSize: 23 },
  sample: { color: colors.gold, lineHeight: 19 },
  loading: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 },
});
