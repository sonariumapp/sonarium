import type { ProviderRef, Track } from './index';

export type Stream = {
  url: string;
  protocol: 'file' | 'http' | 'https' | 'hls';
  mimeType?: string;
  bitrateKbps?: number;
  bitDepth?: number;
  sampleRateHz?: number;
  codec?: string;
  container?: string;
  qualityLabel?: string;
  durationMs?: number;
  contentLengthBytes?: number;
  source: ProviderRef;
  // Upstream source name returned by providers whose report endpoint needs
  // the concrete source that served the stream (Monochrome).
  providerSource?: string;
};

export type LocalFileInfo = {
  fileUri: string;
  fileSize?: number;
  format?: string;
  bitrateKbps?: number;
  sampleRateHz?: number;
  channels?: number;
  fingerprint?: string;
  scannedAtIso?: string;
};

export type StreamCandidate = {
  id: string;
  title: string;
  durationMs?: number;
  thumbnail?: string;
  stream?: Stream;
  lastResolvedAtIso?: string;
  failed: boolean;
  source: ProviderRef;
};

const isLoopbackLocalStreamUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const loopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]';
    return (
      loopback &&
      (parsed.pathname.startsWith('/local/') ||
        parsed.pathname.startsWith('/media/'))
    );
  } catch {
    return false;
  }
};

const isLocalStreamUrl = (url: unknown): boolean =>
  typeof url === 'string' &&
  (url.startsWith('blob:') ||
    url.startsWith('data:') ||
    url.startsWith('file:') ||
    url.startsWith('tauri:') ||
    url.startsWith('asset:') ||
    isLoopbackLocalStreamUrl(url));

export const stripResolutionState = (track: Track): Track => {
  const next = { ...track };
  // Remote candidates are cheap to resolve again, but a local file exists only
  // as its own blob/file URL. Dropping those made imported files unplayable and
  // sent them through a provider search instead.
  const localCandidates = (track.streamCandidates ?? []).filter((candidate) =>
    isLocalStreamUrl(candidate.stream?.url),
  );
  if (localCandidates.length > 0) {
    next.streamCandidates = localCandidates;
  } else {
    delete next.streamCandidates;
  }
  return next;
};
