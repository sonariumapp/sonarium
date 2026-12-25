import type {
  DiscordPresenceHost,
  DiscordPresenceSnapshot,
  DiscordPresenceStatus,
} from '../types/discordPresence';

export class DiscordPresenceAPI {
  #host?: DiscordPresenceHost;

  constructor(host?: DiscordPresenceHost) {
    this.#host = host;
  }

  #withHost<T>(fn: (host: DiscordPresenceHost) => T): T {
    const host = this.#host;
    if (!host) {
      throw new Error('DiscordPresence host not available');
    }
    return fn(host);
  }

  setNowPlaying(snapshot: DiscordPresenceSnapshot): Promise<void> {
    return this.#withHost((host) => host.setNowPlaying(snapshot));
  }

  clear(): Promise<void> {
    return this.#withHost((host) => host.clear());
  }

  getStatus(): Promise<DiscordPresenceStatus> {
    return this.#withHost((host) => host.getStatus());
  }
}
