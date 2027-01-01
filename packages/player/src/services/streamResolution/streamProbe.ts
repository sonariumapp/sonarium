import type { Stream, StreamCandidate } from '@nuclearplayer/model';

import { isLoopbackStreamServerUrl, streamServerUrl } from '../streamServer';

const PROBE_TIMEOUT_MS = 3_000;

const encodeStreamUrl = (url: string): string =>
  btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const probeFetchUrl = async (rawUrl: string): Promise<string | undefined> => {
  if (isLoopbackStreamServerUrl(rawUrl)) {
    return rawUrl;
  }
  if (!/^https?:\/\//i.test(rawUrl)) {
    return undefined;
  }
  try {
    return await streamServerUrl(`/stream/${encodeStreamUrl(rawUrl)}`);
  } catch {
    return undefined;
  }
};

const fetchManifest = async (
  rawUrl: string,
  timeoutMs: number,
): Promise<string | undefined> => {
  if (typeof fetch !== 'function' || timeoutMs <= 0) {
    return undefined;
  }
  const fetchUrl = await probeFetchUrl(rawUrl);
  if (!fetchUrl) {
    return undefined;
  }
  const controller =
    typeof AbortController === 'function' ? new AbortController() : undefined;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    const response = await fetch(fetchUrl, { signal: controller?.signal });
    if (!response.ok) {
      return undefined;
    }
    return await response.text();
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};

export const parseHlsDurationMs = (manifest: string): number | undefined => {
  let totalSeconds = 0;
  let foundSegment = false;
  for (const rawLine of manifest.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('#EXTINF:')) {
      continue;
    }
    const value = Number.parseFloat(
      line.slice('#EXTINF:'.length).split(',')[0],
    );
    if (Number.isFinite(value) && value > 0) {
      totalSeconds += value;
      foundSegment = true;
    }
  }
  return foundSegment ? Math.round(totalSeconds * 1000) : undefined;
};

const parseHlsVariantUrl = (
  manifest: string,
  baseUrl: string,
): string | undefined => {
  const lines = manifest.split(/\r?\n/).map((line) => line.trim());
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].startsWith('#EXT-X-STREAM-INF')) {
      continue;
    }
    for (let next = index + 1; next < lines.length; next++) {
      const line = lines[next];
      if (!line || line.startsWith('#')) {
        continue;
      }
      try {
        return new URL(line, baseUrl).toString();
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
};

export const probeHlsDurationMs = async (
  url: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<number | undefined> => {
  const deadline = Date.now() + timeoutMs;
  let currentUrl = url;
  for (let depth = 0; depth < 2; depth++) {
    const manifest = await fetchManifest(currentUrl, deadline - Date.now());
    if (!manifest) {
      return undefined;
    }
    const durationMs = parseHlsDurationMs(manifest);
    if (durationMs !== undefined) {
      return durationMs;
    }
    const variantUrl = parseHlsVariantUrl(manifest, currentUrl);
    if (!variantUrl || variantUrl === currentUrl) {
      return undefined;
    }
    currentUrl = variantUrl;
  }
  return undefined;
};

export const isClearlyShortDuration = (
  expectedMs: number,
  actualMs: number,
): boolean =>
  expectedMs >= 90_000 &&
  actualMs > 0 &&
  (actualMs < 60_000 || actualMs < expectedMs * 0.5);

export const isTruncatedStream = async (
  candidate: StreamCandidate,
  stream: Stream,
): Promise<boolean> => {
  if (stream.protocol !== 'hls') {
    return false;
  }
  const expectedMs = Math.max(
    candidate.durationMs ?? 0,
    stream.durationMs ?? 0,
  );
  if (expectedMs < 90_000) {
    return false;
  }
  const actualMs = await probeHlsDurationMs(stream.url);
  if (actualMs === undefined) {
    return false;
  }
  return isClearlyShortDuration(expectedMs, actualMs);
};
