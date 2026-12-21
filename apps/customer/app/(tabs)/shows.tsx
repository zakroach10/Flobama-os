import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { api, type Show } from "../../src/api";
import { ReplaysEntry } from "../../src/ReplayCard";
import { formatWhen } from "../../src/theme";
import { BrandHeader, Card, ErrorText, Muted, SampleNote, Screen, SectionTitle, Title } from "../../src/ui";

export default function ShowsScreen() {
  const router = useRouter();
  const [shows, setShows] = useState<Show[]>([]);
  const [sample, setSample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const upcoming = await api.shows(false);
      setShows(upcoming.shows);
      setSample(upcoming.sample);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load shows.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load().finally(() => setRefreshing(false));
      }}
    >
      <BrandHeader kicker="Schedule" />
      <SampleNote show={sample} />
      <ErrorText message={error} />
      <ReplaysEntry />
      <SectionTitle>Coming up</SectionTitle>
      {!loaded ? <Muted>Loading upcoming shows…</Muted> : !error && shows.length === 0 ? <Muted>No upcoming shows are published yet.</Muted> : null}
      {shows.map((show) => (
        <Card key={show.id} onPress={() => router.push(`/show/${show.id}`)}>
          <Title>{show.title}</Title>
          <Muted>
            {formatWhen(show.startsAt)}
            {show.coverCharge ? ` · Cover ${show.coverCharge}` : ""}
          </Muted>
          {show.artists.length ? <Muted>{show.artists.map((artist) => artist.name).join(", ")}</Muted> : null}
        </Card>
      ))}
    </Screen>
  );
}
