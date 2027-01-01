import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSettingsStore } from '../stores/settingsStore';
import {
  createPluginDiscordPresenceHost,
  DEFAULT_DISCORD_APPLICATION_ID,
  DISCORD_APPLICATION_ID_SETTING,
  getDiscordPresenceHostStatus,
  isValidDiscordApplicationId,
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
    useSettingsStore.setState({
      definitions: {},
      values: { 'core.privacy.mediaShield': false },
      loaded: true,
    });
  });

  it('normalizes playing snapshots with artwork, links, buttons and timestamps', () => {
    const activity = normalizeDiscordPresenceSnapshot(
      {
        title: '  Song  ',
        artist: 'Artist',
        album: 'Album',
        artworkUrl: 'https://cdn.example/art.jpg',
        trackUrl: 'https://musicbrainz.org/search?query=release&type=release',
        artistUrl: 'https://musicbrainz.org/search?query=artist&type=artist',
        albumUrl: 'https://musicbrainz.org/search?query=release&type=release',
        isPlaying: true,
        positionSeconds: 65,
        durationSeconds: 240,
        startedAt: 1000,
        buttons: [{ label: 'Open', url: 'https://sonarium.example' }],
      },
      1065,
    );

    expect(activity).toEqual({
      title: 'Song',
      state: 'Artist',
      album: 'Album',
      artworkUrl: 'https://cdn.example/art.jpg',
      detailsUrl: 'https://musicbrainz.org/search?query=release&type=release',
      stateUrl: 'https://musicbrainz.org/search?query=artist&type=artist',
      largeUrl: 'https://musicbrainz.org/search?query=release&type=release',
      startTimestamp: 1000,
      endTimestamp: 1240,
      buttons: [{ label: 'Open', url: 'https://sonarium.example' }],
    });
  });

  it('keeps paused presence clean without a paused label or timestamps', () => {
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

    expect(activity.state).toBe('Artist');
    expect(activity.state).not.toContain('Paused');
    expect(activity.startTimestamp).toBeUndefined();
    expect(activity.endTimestamp).toBeUndefined();
  });

  it('compacts long text with an ellipsis and drops overlong link URLs', () => {
    const long = 'x'.repeat(200);
    const activity = normalizeDiscordPresenceSnapshot({
      title: `  ${long}  `,
      artist: 'Artist\nName',
      album: '   ',
      artworkUrl: 'https://cdn.example/art.jpg',
      albumUrl: `https://example.com/${'a'.repeat(300)}`,
      artistUrl: 'https://musicbrainz.org/search?query=artist&type=artist',
      buttons: [
        { label: '  Get\nSonarium  ', url: 'https://sonariumapp.github.io/' },
        { label: 'y'.repeat(60), url: 'https://example.com/two' },
      ],
      isPlaying: true,
    });

    expect(Array.from(activity.title)).toHaveLength(128);
    expect(activity.title.endsWith('…')).toBe(true);
    expect(activity.state).toBe('Artist Name');
    expect('album' in activity).toBe(false);
    expect('largeUrl' in activity).toBe(false);
    expect(activity.stateUrl).toContain('musicbrainz.org');
    expect(activity.buttons?.[0]).toEqual({
      label: 'Get Sonarium',
      url: 'https://sonariumapp.github.io/',
    });
    expect(Array.from(activity.buttons?.[1]?.label ?? '')).toHaveLength(32);
    expect(activity.buttons?.[1]?.label.endsWith('…')).toBe(true);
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
        'core.privacy.mediaShield': false,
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

  it('accepts only 17-20 digit unsigned snowflake application ids', () => {
    expect(isValidDiscordApplicationId('12345678901234567')).toBe(true);
    expect(isValidDiscordApplicationId('1038970224050962582')).toBe(true);
    expect(isValidDiscordApplicationId('18446744073709551615')).toBe(true);
    expect(isValidDiscordApplicationId('18446744073709551616')).toBe(false);
    expect(isValidDiscordApplicationId('1234567890123456')).toBe(false);
    expect(isValidDiscordApplicationId('123')).toBe(false);
    expect(isValidDiscordApplicationId('99999999999999999999')).toBe(false);
    expect(isValidDiscordApplicationId('103897022405096258a')).toBe(false);
  });

  it('falls back to the default application id when the setting is invalid', async () => {
    useSettingsStore.setState({
      definitions: {},
      values: {
        [DISCORD_APPLICATION_ID_SETTING]: '99999999999999999999',
        'core.privacy.mediaShield': false,
      },
      loaded: true,
    });
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return availableStatus;
      }
      throw new Error('should not be called');
    });

    const status = await getDiscordPresenceHostStatus();
    expect(status.applicationId).toBe(DEFAULT_DISCORD_APPLICATION_ID);
    expect(invoke).toHaveBeenCalledWith(
      'plugin:sonarium-discord-presence|get_status',
      { applicationId: DEFAULT_DISCORD_APPLICATION_ID },
    );
  });

  it('passes through installed state and native application id', async () => {
    invoke.mockResolvedValue({
      available: true,
      installed: false,
      connected: false,
      signedIn: false,
      endpoint: 'android-binder-rpc',
      applicationId: '1038970224050962582',
      reason: 'Official Discord app (com.discord) is not installed',
      lastError: 'Official Discord app (com.discord) is not installed',
    });

    await expect(getDiscordPresenceHostStatus()).resolves.toMatchObject({
      available: true,
      installed: false,
      connected: false,
      signedIn: false,
      endpoint: 'android-binder-rpc',
      applicationId: '1038970224050962582',
      reason: 'Official Discord app (com.discord) is not installed',
      lastError: 'Official Discord app (com.discord) is not installed',
    });
  });

  it('surfaces string and malformed native status failures', async () => {
    invoke.mockRejectedValueOnce(
      'plugin sonarium-discord-presence is not allowed by the ACL',
    );
    await expect(getDiscordPresenceHostStatus()).resolves.toMatchObject({
      available: false,
      reason: 'plugin sonarium-discord-presence is not allowed by the ACL',
    });

    invoke.mockResolvedValueOnce(null);
    await expect(getDiscordPresenceHostStatus()).resolves.toMatchObject({
      available: false,
      reason: 'Discord Rich Presence returned an invalid status',
    });
  });

  it('clears a stale local error once the native status is connected', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return availableStatus;
      }
      throw 'official Discord app is not installed';
    });

    const host = createPluginDiscordPresenceHost('plugin.one');
    await expect(
      host.setNowPlaying({ title: 'Song', artist: 'Artist', isPlaying: true }),
    ).rejects.toMatchObject({
      code: 'discord-presence-failed',
      message: 'official Discord app is not installed',
    });

    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return {
          ...availableStatus,
          connected: true,
          signedIn: true,
        };
      }
      throw new Error('should not be called');
    });
    const status = await getDiscordPresenceHostStatus();
    expect(status.lastError).toBeUndefined();
    expect(status.reason).toBeUndefined();
  });

  it('blocks presence updates while the media privacy shield is on', async () => {
    useSettingsStore.setState({
      definitions: {},
      values: { 'core.privacy.mediaShield': true },
      loaded: true,
    });
    invoke.mockImplementation(async () => {
      throw new Error('should not be called');
    });

    const host = createPluginDiscordPresenceHost('plugin.one');
    await expect(
      host.setNowPlaying({ title: 'Song', artist: 'Artist', isPlaying: true }),
    ).rejects.toMatchObject({
      code: 'discord-presence-blocked',
      message: expect.stringContaining('Media privacy shield is on'),
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('allows presence updates by default when the media privacy shield is off', async () => {
    useSettingsStore.setState({
      definitions: {},
      values: {},
      loaded: true,
    });
    invoke.mockImplementation(async (command: string) => {
      if (command === 'plugin:sonarium-discord-presence|get_status') {
        return availableStatus;
      }
      if (command === 'plugin:sonarium-discord-presence|set_activity') {
        return { ok: true };
      }
      throw new Error(`unexpected command: ${command}`);
    });

    const host = createPluginDiscordPresenceHost('plugin.one');
    await expect(
      host.setNowPlaying({ title: 'Song', artist: 'Artist', isPlaying: true }),
    ).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledWith(
      'plugin:sonarium-discord-presence|set_activity',
      expect.objectContaining({
        applicationId: '1038970224050962582',
      }),
    );
  });

  it('truncates text without splitting surrogate pairs', () => {
    const activity = normalizeDiscordPresenceSnapshot({
      title: '🎵'.repeat(130),
      artist: 'Artist',
      isPlaying: true,
    });
    expect(Array.from(activity.title)).toHaveLength(128);
    expect(activity.title).toBe(`${'🎵'.repeat(127)}…`);
  });
});
