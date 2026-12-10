import type { StreamCandidate } from '@nuclearplayer/model';
import type { StreamingProvider } from '@nuclearplayer/plugin-sdk';

import { monochromeHost } from './monochromeHost';
import { providersHost } from './providersHost';

export const MONOCHROME_PROVIDER_ID = 'sonarium-monochrome';

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(feat|featuring|ft)\.?\s+.*$/i, '')
    .replace(/[([{].*?[)\]}]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const scoreResult = (
  result: { title: string; channel: string | null },
  artist: string,
  title: string,
): number => {
  const wantedTitle = normalize(title);
  const wantedArtist = normalize(artist);
  const resultTitle = normalize(result.title);
  const resultChannel = normalize(result.channel ?? '');

  let score = 0;
  if (wantedTitle && resultTitle === wantedTitle) {
    score += 100;
  } else if (
    wantedTitle &&
    (resultTitle.includes(wantedTitle) || wantedTitle.includes(resultTitle))
  ) {
    score += 60;
  }
  if (
    wantedArtist &&
    resultChannel &&
    (resultChannel.includes(wantedArtist) ||
      wantedArtist.includes(resultChannel))
  ) {
    score += 40;
  }
  return score;
};

export const registerBuiltInMonochromeProvider = (): void => {
  if (providersHost.get(MONOCHROME_PROVIDER_ID, 'streaming')) {
    return;
  }

  const provider: StreamingProvider = {
    id: MONOCHROME_PROVIDER_ID,
    kind: 'streaming',
    name: 'Monochrome',
    searchForTrack: async (
      artist: string,
      title: string,
    ): Promise<StreamCandidate[]> => {
      const query = [artist, title].filter(Boolean).join(' ').trim();
      if (!query) {
        return [];
      }

      const results = await monochromeHost.search(query, 12);
      return results
        .map((result) => ({
          result,
          score: scoreResult(result, artist, title),
        }))
        .sort((a, b) => b.score - a.score)
        .map(({ result }) => ({
          id: result.id,
          title: result.title,
          durationMs:
            result.duration === null
              ? undefined
              : Math.round(result.duration * 1000),
          thumbnail: result.thumbnail ?? undefined,
          failed: false,
          source: { provider: MONOCHROME_PROVIDER_ID, id: result.id },
        }));
    },
    getStreamUrl: async (candidateId: string) => {
      const info = await monochromeHost.getStream(candidateId);
      const container = info.container ?? 'flac';
      const mimeType =
        container === 'flac'
          ? 'audio/flac'
          : container === 'mp3'
            ? 'audio/mpeg'
            : container === 'webm'
              ? 'audio/webm'
              : container === 'ogg'
                ? 'audio/ogg'
                : 'audio/mp4';
      return {
        url: info.stream_url,
        protocol: 'https',
        mimeType,
        container,
        codec: info.codec ?? undefined,
        durationMs:
          info.duration === null ? undefined : Math.round(info.duration * 1000),
        bitrateKbps: info.bitrate ?? undefined,
        bitDepth: info.bit_depth ?? undefined,
        sampleRateHz: info.sample_rate ?? undefined,
        source: { provider: MONOCHROME_PROVIDER_ID, id: candidateId },
      };
    },
  };

  providersHost.register(provider);
};
