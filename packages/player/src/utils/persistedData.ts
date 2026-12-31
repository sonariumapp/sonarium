import type {
  AlbumRef,
  ArtistCredit,
  ArtistRef,
  Artwork,
  ArtworkSet,
  LocalFileInfo,
  ProviderRef,
  ReplayGainInfo,
  Stream,
  StreamCandidate,
  Track,
} from '@nuclearplayer/model';

const ARTWORK_PURPOSES = new Set([
  'avatar',
  'cover',
  'background',
  'thumbnail',
]);
const STREAM_PROTOCOLS = new Set(['file', 'http', 'https', 'hls']);

export const LEGACY_TIMESTAMP_ISO = '1970-01-01T00:00:00.000Z';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Old persisted refs sometimes stored provider/id at the top level instead of
// nesting them under source. Move them into source while keeping validation strict.
const withLegacySource = (value: unknown): unknown => {
  if (!isRecord(value) || isRecord(value.source)) {
    return value;
  }
  if (typeof value.provider !== 'string' || typeof value.id !== 'string') {
    return value;
  }
  const { provider, id, url, ...rest } = value;
  const source: ProviderRef = {
    provider,
    id,
    ...(typeof url === 'string' ? { url } : {}),
  };
  return { ...rest, source };
};

export const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

export const sanitizeProviderRef = (value: unknown): ProviderRef | null => {
  if (
    !isRecord(value) ||
    typeof value.provider !== 'string' ||
    typeof value.id !== 'string'
  ) {
    return null;
  }
  const ref: ProviderRef = { provider: value.provider, id: value.id };
  if (typeof value.url === 'string') {
    ref.url = value.url;
  }
  return ref;
};

const sanitizeArtwork = (value: unknown): Artwork | null => {
  if (!isRecord(value) || typeof value.url !== 'string' || !value.url) {
    return null;
  }
  const artwork: Artwork = { url: value.url };
  const width = finiteNumber(value.width);
  const height = finiteNumber(value.height);
  if (width !== undefined) {
    artwork.width = width;
  }
  if (height !== undefined) {
    artwork.height = height;
  }
  if (
    typeof value.purpose === 'string' &&
    ARTWORK_PURPOSES.has(value.purpose)
  ) {
    artwork.purpose = value.purpose as Artwork['purpose'];
  }
  const source = sanitizeProviderRef(value.source);
  if (source) {
    artwork.source = source;
  }
  return artwork;
};

export const sanitizeArtworkSet = (value: unknown): ArtworkSet | undefined => {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    return undefined;
  }
  const items = value.items
    .map(sanitizeArtwork)
    .filter((item): item is Artwork => item !== null);
  return items.length > 0 ? { items } : undefined;
};

const sanitizeArtistCredit = (value: unknown): ArtistCredit | null => {
  if (!isRecord(value) || typeof value.name !== 'string') {
    return null;
  }
  const roles = Array.isArray(value.roles)
    ? value.roles.filter((role): role is string => typeof role === 'string')
    : [];
  const credit: ArtistCredit = { name: value.name, roles };
  const source = sanitizeProviderRef(value.source);
  if (source) {
    credit.source = source;
  }
  return credit;
};

export const sanitizeArtistCredits = (value: unknown): ArtistCredit[] =>
  Array.isArray(value)
    ? value
        .map(sanitizeArtistCredit)
        .filter((artist): artist is ArtistCredit => artist !== null)
    : [];

export const sanitizeArtistRef = (value: unknown): ArtistRef | null => {
  value = withLegacySource(value);
  if (!isRecord(value) || typeof value.name !== 'string') {
    return null;
  }
  const source = sanitizeProviderRef(value.source);
  if (!source) {
    return null;
  }
  const artist: ArtistRef = { name: value.name, source };
  if (typeof value.disambiguation === 'string') {
    artist.disambiguation = value.disambiguation;
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    artist.artwork = artwork;
  }
  return artist;
};

export const sanitizeArtistRefs = (value: unknown): ArtistRef[] =>
  Array.isArray(value)
    ? value
        .map(sanitizeArtistRef)
        .filter((artist): artist is ArtistRef => artist !== null)
    : [];

export const sanitizeAlbumRef = (value: unknown): AlbumRef | null => {
  value = withLegacySource(value);
  if (!isRecord(value) || typeof value.title !== 'string') {
    return null;
  }
  const source = sanitizeProviderRef(value.source);
  if (!source) {
    return null;
  }
  const album: AlbumRef = { title: value.title, source };
  if (Array.isArray(value.artists)) {
    const artists = sanitizeArtistRefs(value.artists);
    if (artists.length > 0) {
      album.artists = artists;
    }
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    album.artwork = artwork;
  }
  return album;
};

const sanitizeReplayGain = (value: unknown): ReplayGainInfo | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const gain: ReplayGainInfo = {};
  const trackGainDb = finiteNumber(value.trackGainDb);
  const trackPeak = finiteNumber(value.trackPeak);
  const albumGainDb = finiteNumber(value.albumGainDb);
  const albumPeak = finiteNumber(value.albumPeak);
  if (trackGainDb !== undefined) {
    gain.trackGainDb = trackGainDb;
  }
  if (trackPeak !== undefined) {
    gain.trackPeak = trackPeak;
  }
  if (albumGainDb !== undefined) {
    gain.albumGainDb = albumGainDb;
  }
  if (albumPeak !== undefined) {
    gain.albumPeak = albumPeak;
  }
  return Object.keys(gain).length > 0 ? gain : undefined;
};

const sanitizeLocalFile = (value: unknown): LocalFileInfo | undefined => {
  if (!isRecord(value) || typeof value.fileUri !== 'string') {
    return undefined;
  }
  const localFile: LocalFileInfo = { fileUri: value.fileUri };
  const fileSize = finiteNumber(value.fileSize);
  if (fileSize !== undefined) {
    localFile.fileSize = fileSize;
  }
  if (typeof value.format === 'string') {
    localFile.format = value.format;
  }
  const bitrateKbps = finiteNumber(value.bitrateKbps);
  if (bitrateKbps !== undefined) {
    localFile.bitrateKbps = bitrateKbps;
  }
  const sampleRateHz = finiteNumber(value.sampleRateHz);
  if (sampleRateHz !== undefined) {
    localFile.sampleRateHz = sampleRateHz;
  }
  const channels = finiteNumber(value.channels);
  if (channels !== undefined) {
    localFile.channels = channels;
  }
  if (typeof value.fingerprint === 'string') {
    localFile.fingerprint = value.fingerprint;
  }
  if (typeof value.scannedAtIso === 'string') {
    localFile.scannedAtIso = value.scannedAtIso;
  }
  return localFile;
};

const sanitizeStream = (
  value: unknown,
  fallbackSource: ProviderRef,
): Stream | undefined => {
  if (!isRecord(value) || typeof value.url !== 'string' || !value.url) {
    return undefined;
  }
  const rawProtocol = typeof value.protocol === 'string' ? value.protocol : '';
  const protocol = STREAM_PROTOCOLS.has(rawProtocol)
    ? (rawProtocol as Stream['protocol'])
    : value.url.startsWith('https://')
      ? 'https'
      : value.url.startsWith('http://')
        ? 'http'
        : 'file';
  const source = sanitizeProviderRef(value.source) ?? fallbackSource;
  const stream: Stream = {
    url: value.url,
    protocol,
    source,
  };
  if (typeof value.mimeType === 'string') {
    stream.mimeType = value.mimeType;
  }
  if (typeof value.codec === 'string') {
    stream.codec = value.codec;
  }
  if (typeof value.container === 'string') {
    stream.container = value.container;
  }
  if (typeof value.qualityLabel === 'string') {
    stream.qualityLabel = value.qualityLabel;
  }
  if (typeof value.providerSource === 'string') {
    stream.providerSource = value.providerSource;
  }
  const bitrateKbps = finiteNumber(value.bitrateKbps);
  if (bitrateKbps !== undefined) {
    stream.bitrateKbps = bitrateKbps;
  }
  const bitDepth = finiteNumber(value.bitDepth);
  if (bitDepth !== undefined) {
    stream.bitDepth = bitDepth;
  }
  const sampleRateHz = finiteNumber(value.sampleRateHz);
  if (sampleRateHz !== undefined) {
    stream.sampleRateHz = sampleRateHz;
  }
  const durationMs = finiteNumber(value.durationMs);
  if (durationMs !== undefined) {
    stream.durationMs = durationMs;
  }
  const contentLengthBytes = finiteNumber(value.contentLengthBytes);
  if (contentLengthBytes !== undefined) {
    stream.contentLengthBytes = contentLengthBytes;
  }
  return stream;
};

const sanitizeStreamCandidate = (value: unknown): StreamCandidate | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.title !== 'string'
  ) {
    return null;
  }
  const source = sanitizeProviderRef(value.source);
  if (!source) {
    return null;
  }
  const candidate: StreamCandidate = {
    id: value.id,
    title: value.title,
    failed: value.failed === true,
    source,
  };
  const durationMs = finiteNumber(value.durationMs);
  if (durationMs !== undefined) {
    candidate.durationMs = durationMs;
  }
  if (typeof value.thumbnail === 'string') {
    candidate.thumbnail = value.thumbnail;
  }
  if (typeof value.lastResolvedAtIso === 'string') {
    candidate.lastResolvedAtIso = value.lastResolvedAtIso;
  }
  const stream = sanitizeStream(value.stream, source);
  if (stream) {
    candidate.stream = stream;
  }
  return candidate;
};

export const sanitizeTrack = (value: unknown): Track | null => {
  value = withLegacySource(value);
  if (!isRecord(value) || typeof value.title !== 'string') {
    return null;
  }
  const source = sanitizeProviderRef(value.source);
  if (!source) {
    return null;
  }
  const track: Track = {
    title: value.title,
    artists: sanitizeArtistCredits(value.artists),
    source,
  };
  const album = sanitizeAlbumRef(value.album);
  if (album) {
    track.album = album;
  }
  const durationMs = finiteNumber(value.durationMs);
  if (durationMs !== undefined) {
    track.durationMs = durationMs;
  }
  const trackNumber = finiteNumber(value.trackNumber);
  if (trackNumber !== undefined) {
    track.trackNumber = trackNumber;
  }
  if (typeof value.disc === 'string') {
    track.disc = value.disc;
  }
  const artwork = sanitizeArtworkSet(value.artwork);
  if (artwork) {
    track.artwork = artwork;
  }
  if (Array.isArray(value.tags)) {
    track.tags = value.tags.filter(
      (tag): tag is string => typeof tag === 'string',
    );
  }
  const localFile = sanitizeLocalFile(value.localFile);
  if (localFile) {
    track.localFile = localFile;
  }
  const replayGain = sanitizeReplayGain(value.replayGain);
  if (replayGain) {
    track.replayGain = replayGain;
  }
  if (Array.isArray(value.streamCandidates)) {
    const candidates = value.streamCandidates
      .map(sanitizeStreamCandidate)
      .filter((candidate): candidate is StreamCandidate => candidate !== null);
    if (candidates.length > 0) {
      track.streamCandidates = candidates;
    }
  }
  return track;
};
