import { describe, expect, it, vi } from 'vitest';

import { DiscordPresenceAPI } from './discordPresence';

describe('DiscordPresenceAPI', () => {
  it('delegates to the host', async () => {
    const host = {
      getStatus: vi.fn().mockResolvedValue({ available: true }),
      setNowPlaying: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    };
    const api = new DiscordPresenceAPI(host);

    await api.setNowPlaying({
      title: 'Song',
      artist: 'Artist',
      isPlaying: true,
    });
    await api.clear();
    expect(await api.getStatus()).toEqual({ available: true });
    expect(host.setNowPlaying).toHaveBeenCalledWith({
      title: 'Song',
      artist: 'Artist',
      isPlaying: true,
    });
    expect(host.clear).toHaveBeenCalled();
    expect(host.getStatus).toHaveBeenCalled();
  });

  it('throws when the host is unavailable', () => {
    const api = new DiscordPresenceAPI();
    expect(() => api.getStatus()).toThrow('DiscordPresence host not available');
  });
});
