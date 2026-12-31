export type DiscordPresenceButton = {
  label: string;
  url: string;
};

export type DiscordPresenceSnapshot = {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  /** Song/title link (details_url), max 256 chars. */
  trackUrl?: string;
  /** Artist line link (state_url), max 256 chars. */
  artistUrl?: string;
  /** Album line/artwork link (assets.large_url), max 256 chars. */
  albumUrl?: string;
  isPlaying: boolean;
  positionSeconds?: number;
  durationSeconds?: number;
  /** Unix seconds; only sent while playing. */
  startedAt?: number;
  buttons?: DiscordPresenceButton[];
};

export type DiscordPresenceStatus = {
  available: boolean;
  installed?: boolean;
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
