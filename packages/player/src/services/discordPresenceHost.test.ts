import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import {
  createPluginDiscordPresenceHost,
  DISCORD_APPLICATION_ID_SETTING,
  getDiscordPresenceHostStatus,
  normalizeDiscordPresenceSnapshot,
  releaseDiscordPresenceOwner,
  resetDiscordPresenceHostForTests,
} from './discordPresenceHost';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const availableStatus = {
  available: true,
  endpoint: 'discord-ipc',
  connected: true,
  signedIn: true,
};

describe('discord presence host', () => {
  beforeEach(() => {
    invoke.mockReset();
    resetDiscordPresenceHostForTests();
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
  });

  it('normalizes playing snapshots with artwork, buttons, stats and timestamps', () => {
    const activity = normalizeDiscordPresenceSnapshot(
      {
        title: '  Song  ',
        artist: 'Artist',
        album: 'Album',
        artworkUrl: 'https://cdn.example/art.jpg',
        trackUrl: 'https://sonarium.example/track',
        isPlaying: true,
        positionSeconds: 65,
        durationSeconds: 240,
        startedAt: 1000,
        buttons: [{ label: 'Open', url: 'https://sonarium.example' }],
        listeningStats: { summary: '12 plays' },
      },
      1065,
    );

    expect(activity).toEqual({
      title: 'Song',
      state: 'Artist · 12 plays',
      album: 'Album',
      artworkUrl: 'https://cdn.example/art.jpg',
      detailsUrl: 'https://sonarium.example/track',
      startTimestamp: 1000,
      endTimestamp: 1240,
      buttons: [{ label: 'Open', url: 'https://sonarium.example' }],
    });
  });

  it('renders a fixed elapsed/remaining readout for paused presence and omits timestamps', () => {
    const activity = normalizeDiscordPresenceSnapshot(
      {
        title: 'Song',
        artist: 'Artist',
        isPlaying: false,
        positionSeconds: 83,
        durationSeconds: 245,
        startedAt: 1000,
      },
      1200,
    );

    expect(activity.state).toBe('Artist · Paused · 1:23 / 4:05');
    expect(activity.startTimestamp).toBeUndefined();
    expect(activity.endTimestamp).toBeUndefined();
  });

  it('validates required fields, buttons, URLs and future timestamps', () => {
    expect(() =>
      normalizeDiscordPresenceSnapshot({
        title: ' ',
        artist: 'Artist',
        isPlaying: true,
      }),
    ).toThrow('title must not be empty');

    expect(() =>
      normalizeDiscordPresenceSnapshot({
        title: 'Song',
        artist: 'Artist',
        isPlaying: true,
        artworkUrl: 'javascript:alert(1)',
      }),
    ).toThrow('artworkUrl must be an http(s) URL');

    expect(() =>
      normalizeDiscordPresenceSnapshot({
        title: 'Song',
        artist: 'Artist',
        isPlaying: true,
        buttons: [
          { label: 'One', url: 'https://a.example' },
          { label: 'Two', url: 'https://b.example' },
          { label: 'Three', url: 'https://c.example' },
        ],
      }),
    ).toThrow('at most 2');

    expect(() =>
      normalizeDiscordPresenceSnapshot(
        {
          title: 'Song',
          artist: 'Artist',
          isPlaying: true,
          startedAt: 9999,
        },
        1000,
      ),
    ).toThrow('must not be in the future');
  });

  it('uses the configured application id and hands ownership to the latest writer', async () => {
    useSettingsStore.setState({
      definitions: {},
      values: {
        [DISCORD_APPLICATION_ID_SETTING]: '123456789012345678',
      },
      loaded: true,
    });
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return availableStatus;
      }
      return { reconnected: false };
    });
    const first = createPluginDiscordPresenceHost('plugin.one');
    const second = createPluginDiscordPresenceHost('plugin.two');

    await first.setNowPlaying({
      title: 'First',
      artist: 'Artist',
      isPlaying: true,
    });
    expect(invoke).toHaveBeenCalledWith(
      'plugin:sonarium-discord-presence|set_activity',
      expect.objectContaining({ applicationId: '123456789012345678' }),
    );
    expect((await first.getStatus()).ownerPluginId).toBe('plugin.one');

    await second.setNowPlaying({
      title: 'Second',
      artist: 'Artist',
      isPlaying: false,
    });
    expect((await second.getStatus()).ownerPluginId).toBe('plugin.two');

    invoke.mockClear();
    await first.clear();
    expect(invoke).not.toHaveBeenCalledWith(
      'plugin:sonarium-discord-presence|clear_activity',
    );

    await second.clear();
    expect(invoke).toHaveBeenCalledWith(
      'plugin:sonarium-discord-presence|clear_activity',
    );
    expect((await second.getStatus()).ownerPluginId).toBeNull();
  });

  it('reports unavailable hosts without throwing from getStatus', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return {
          available: false,
          reason: 'native SDK not included',
          endpoint: 'android',
        };
      }
      throw new Error('should not be called');
    });

    const status = await getDiscordPresenceHostStatus();
    expect(status).toMatchObject({
      available: false,
      reason: 'native SDK not included',
      endpoint: 'android',
      applicationId: '1038970224050962582',
    });

    const host = createPluginDiscordPresenceHost('plugin.one');
    await expect(
      host.setNowPlaying({ title: 'Song', artist: 'Artist', isPlaying: true }),
    ).rejects.toMatchObject({
      code: 'discord-presence-unavailable',
      message: 'native SDK not included',
    });
  });

  it('clears presence when the owning plugin worker is released', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return availableStatus;
      }
      return { reconnected: false };
    });
    const host = createPluginDiscordPresenceHost('plugin.one');
    await host.setNowPlaying({
      title: 'Song',
      artist: 'Artist',
      isPlaying: true,
    });
    invoke.mockClear();

    releaseDiscordPresenceOwner('plugin.one');
    expect(invoke).toHaveBeenCalledWith(
      'plugin:sonarium-discord-presence|clear_activity',
    );
  });
});
