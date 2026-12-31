import { AudioSource } from '@nuclearplayer/hifi';
import type { StreamCandidate } from '@nuclearplayer/model';

import { isAndroidRuntime } from '../../utils/runtime';
import {
  isRequestBlocked,
  isStrictOfflineEnabled,
  StrictOfflineError,
} from '../privacyGuard';
import { describeRequestUrl } from '../privacyLog';
import {
  appendStreamAuthToken,
  getStreamServerInfo,
  isLoopbackStreamServerUrl,
  withCurrentStreamServerAuth,
} from '../streamServer';

type ResolvedStream = NonNullable<StreamCandidate['stream']>;

export class AudioSourceFactory {
  async fromCandidate(candidate: StreamCandidate): Promise<AudioSource> {
    const { stream } = candidate;
    if (!stream) {
      if (isRequestBlocked(candidate.id)) {
        throw new StrictOfflineError(describeRequestUrl(candidate.id).host);
      }
      return { url: candidate.id, protocol: 'http' };
    }

    const isLocalUrl = this.isLocalUrl(stream.url);
    const isLoopbackServerUrl = isLoopbackStreamServerUrl(stream.url);
    if (!isLocalUrl && !isLoopbackServerUrl && isRequestBlocked(stream.url)) {
      // Direct native playback and HLS bypass the loopback proxy, so reject
      // remote stream URLs here before they can reach the audio engine.
      throw new StrictOfflineError(describeRequestUrl(stream.url).host);
    }

    if (stream.protocol === 'hls') {
      return { url: stream.url, protocol: 'hls' };
    }

    // ExoPlayer has no CORS restrictions and handles redirects/range requests
    // itself. Feeding it the provider URL directly removes the extra local
    // proxy hop that causes stalls and rebuffering on high-bitrate FLAC.
    if (
      !isLocalUrl &&
      !isLoopbackServerUrl &&
      this.useNativeEngine() &&
      this.isNativeFriendly(candidate)
    ) {
      return {
        url: stream.url,
        protocol: stream.protocol,
        mimeType: stream.mimeType,
      };
    }

    if (isLocalUrl) {
      return {
        url: stream.url,
        protocol: stream.protocol,
        mimeType: stream.mimeType,
      };
    }

    if (isLoopbackServerUrl) {
      const info = await getStreamServerInfo();
      return {
        url: withCurrentStreamServerAuth(stream.url, info),
        protocol: stream.protocol,
        mimeType: stream.mimeType,
      };
    }

    const { port, token } = await getStreamServerInfo();
    const proxyUrl = this.proxiedUrl(stream.url, port, token);

    const durationMs = stream.durationMs ?? candidate.durationMs;
    const mseMimeType = `audio/mp4; codecs="${stream.codec ?? 'mp4a.40.2'}"`;
    const mseCodecSupported =
      typeof MediaSource === 'undefined' ||
      typeof MediaSource.isTypeSupported !== 'function' ||
      MediaSource.isTypeSupported(mseMimeType);
    if (this.isFmp4(stream) && durationMs && mseCodecSupported) {
      return {
        url: proxyUrl,
        protocol: 'mse',
        durationSeconds: durationMs / 1000,
        codec: stream.codec,
      };
    }

    return {
      url: proxyUrl,
      protocol: stream.protocol,
      mimeType: stream.mimeType,
    };
  }

  private useNativeEngine(): boolean {
    // Native engine is built in when available (no toggle). Strict offline mode
    // stays on the loopback proxy so the request gate can enforce it.
    return isAndroidRuntime() && !isStrictOfflineEnabled();
  }

  private isNativeFriendly(candidate: StreamCandidate): boolean {
    // Monochrome serves self-contained HTTPS URLs with the session in the
    // query string, so the native player can fetch them without the proxy.
    return candidate.source?.provider === 'sonarium-monochrome';
  }

  // Exact scheme/host matching instead of substring checks: a parsed host can
  // never be spoofed by trailing content (e.g. http://asset.localhost.evil.tld).
  private isLocalUrl(raw: string): boolean {
    const localSchemes = new Set([
      'blob:',
      'data:',
      'file:',
      'tauri:',
      'asset:',
    ]);
    try {
      const url = new URL(raw);
      if (localSchemes.has(url.protocol)) {
        return true;
      }
      return url.protocol === 'http:' && url.host === 'asset.localhost';
    } catch {
      const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(raw)?.[1];
      return (
        scheme !== undefined && localSchemes.has(`${scheme.toLowerCase()}:`)
      );
    }
  }

  // Encode the URL in base64 and proxy through the local streaming server to bypass CORS
  // Check packages/player/src-tauri/src/stream_server.rs to see how this works
  private proxiedUrl(url: string, port: number, token: string): string {
    const encoded = btoa(url)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    return appendStreamAuthToken(
      `http://127.0.0.1:${port}/stream/${encoded}`,
      token,
    );
  }

  private isFmp4(stream: ResolvedStream): boolean {
    // Android WebView's MediaSource path is unreliable for this stream
    // server, so always use the plain audio element there.
    if (isAndroidRuntime()) {
      return false;
    }
    return (
      stream.container === 'm4a' ||
      stream.mimeType?.includes('audio/mp4') === true
    );
  }
}
