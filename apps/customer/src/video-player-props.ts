export type VideoPlayerProps = {
  uri: string;
  poster?: string;
  onPlaybackReady?: () => void;
  onPlaybackError?: () => void;
};
