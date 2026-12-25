export type DiscordPresenceButton = {
  label: string;
  url: string;
};

export type DiscordPresenceListeningStats = {
  /** Short human-readable listening stat, e.g. "1,234 plays · 56h listened". */
  summary?: string;
  totalPlays?: number;
  artistPlays?: number;
};

export type DiscordPresenceSnapshot = {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  trackUrl?: string;
  isPlaying: boolean;
  positionSeconds?: number;
  durationSeconds?: number;
  /** Unix seconds; only sent while playing. */
  startedAt?: number;
  buttons?: DiscordPresenceButton[];
  listeningStats?: DiscordPresenceListeningStats;
};

export type DiscordPresenceStatus = {
  available: boolean;
  reason?: string;
  endpoint?: string;
  applicationId?: string;
  connected?: boolean;
  signedIn?: boolean;
  enabled?: boolean;
  ownerPluginId?: string | null;
  lastError?: string;
};

export type DiscordPresenceHost = {
  setNowPlaying: (snapshot: DiscordPresenceSnapshot) => Promise<void>;
  clear: () => Promise<void>;
  getStatus: () => Promise<DiscordPresenceStatus>;
};
