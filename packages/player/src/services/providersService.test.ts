import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type {
  MetadataProvider,
  ProviderDescriptor,
  ProviderKind,
} from '@nuclearplayer/plugin-sdk';

import { useProvidersStore } from '../stores/providersStore';
import { providersHost } from './providersHost';

const createProvider = <K extends ProviderKind>(
  id: string,
  kind: K,
  name: string,
) => ({ id, kind, name }) as ProviderDescriptor<K>;

beforeEach(() => {
  providersHost.clear();
});

afterEach(() => {
  providersHost.clear();
});
describe('Providers service', () => {
  it('register returns id and re-register replaces implementation', () => {
    const p1 = createProvider('test-prov-1', 'metadata', 'One');
    expect(providersHost.register(p1)).toBe('test-prov-1');
    expect(providersHost.get('test-prov-1', 'metadata')?.name).toBe('One');

    const p1b = createProvider('test-prov-1', 'metadata', 'Two');
    expect(providersHost.register(p1b)).toBe('test-prov-1');
    expect(providersHost.get('test-prov-1', 'metadata')?.name).toBe('Two');

    const listMeta = providersHost.list('metadata');
    expect(listMeta).toMatchInlineSnapshot(`
      [
        {
          "id": "test-prov-1",
          "kind": "metadata",
          "name": "Two",
        },
      ]
    `);
  });

  it('list by kind and list all', () => {
    const pMeta = createProvider('test-prov-2', 'metadata', 'Meta');
    const pLyrics = createProvider('test-prov-3', 'lyrics', 'Lyrics');

    providersHost.register(pMeta);
    providersHost.register(pLyrics);

    const listMeta = providersHost.list('metadata');
    const listLyrics = providersHost.list('lyrics');
    const listAll = providersHost.list();

    expect(listMeta).toMatchInlineSnapshot(`
      [
        {
          "id": "test-prov-2",
          "kind": "metadata",
          "name": "Meta",
        },
      ]
    `);
    expect(listLyrics).toMatchInlineSnapshot(`
      [
        {
          "id": "test-prov-3",
          "kind": "lyrics",
          "name": "Lyrics",
        },
      ]
    `);
    expect(listAll).toMatchInlineSnapshot(`
      [
        {
          "id": "test-prov-2",
          "kind": "metadata",
          "name": "Meta",
        },
        {
          "id": "test-prov-3",
          "kind": "lyrics",
          "name": "Lyrics",
        },
      ]
    `);
  });

  it('get by id returns descriptor', () => {
    const p = createProvider('test-prov-4', 'metadata', 'Getter');
    providersHost.register(p);
    expect(providersHost.get('test-prov-4', 'metadata')).toMatchInlineSnapshot(`
      {
        "id": "test-prov-4",
        "kind": "metadata",
        "name": "Getter",
      }
    `);
  });

  it('unregister removes from byId and byKind', () => {
    const p = createProvider('test-prov-5', 'metadata', 'ToRemove');
    providersHost.register(p);

    expect(providersHost.unregister('test-prov-5')).toBe(true);
    expect(providersHost.get('test-prov-5', 'metadata')).toBeUndefined();

    expect(providersHost.list('metadata').length).toBe(0);
  });

  it('unregister returns false for non-existent id', () => {
    expect(providersHost.unregister('missing-id')).toBe(false);
  });

  it('falls back to the preferred streaming provider when the active plugin unregisters', () => {
    providersHost.register(createProvider('youtube', 'streaming', 'YouTube'));
    providersHost.register(
      createProvider('sonarium-monochrome', 'streaming', 'Monochrome'),
    );
    providersHost.register(
      createProvider('soundcloud-stream', 'streaming', 'SoundCloud'),
    );
    providersHost.setActive('streaming', 'soundcloud-stream');

    providersHost.unregister('soundcloud-stream');

    expect(useProvidersStore.getState().active.streaming).toBe(
      'sonarium-monochrome',
    );
  });

  it('get returns undefined when kind does not match', () => {
    const provider = createProvider('test-prov-6', 'metadata', 'WrongKind');
    providersHost.register(provider);

    expect(providersHost.get('test-prov-6', 'streaming')).toBeUndefined();
  });

  it('keeps a persisted active provider id when a different provider registers first', () => {
    useProvidersStore.setState({ active: { metadata: 'persisted-id' } });

    const first = createProvider('first-id', 'metadata', 'First');
    providersHost.register(first);

    expect(useProvidersStore.getState().active.metadata).toBe('persisted-id');

    const persisted = createProvider('persisted-id', 'metadata', 'Persisted');
    providersHost.register(persisted);

    expect(useProvidersStore.getState().active.metadata).toBe('persisted-id');
  });

  describe('resolveActiveOnBootstrap', () => {
    it('prefers spotify metadata, monochrome streaming and deezer dashboard on first boot', () => {
      providersHost.register(createProvider('first-meta', 'metadata', 'First'));
      providersHost.register(createProvider('spotify', 'metadata', 'Spotify'));
      providersHost.register(
        createProvider('first-stream', 'streaming', 'First'),
      );
      providersHost.register(
        createProvider('monochrome', 'streaming', 'Monochrome'),
      );
      providersHost.register(
        createProvider('first-dash', 'dashboard', 'First'),
      );
      providersHost.register(
        createProvider('deezer-charts', 'dashboard', 'Deezer'),
      );

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.metadata).toBe('spotify');
      expect(useProvidersStore.getState().active.streaming).toBe('monochrome');
      expect(useProvidersStore.getState().active.dashboard).toBe(
        'deezer-charts',
      );
    });

    it('falls back to the first available provider when the persisted id is not registered', () => {
      useProvidersStore.setState({ active: { metadata: 'ghost' } });
      providersHost.register(createProvider('real', 'metadata', 'Real'));

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.metadata).toBe('real');
    });

    it('keeps the persisted id when the matching provider is registered', () => {
      providersHost.register(createProvider('first', 'metadata', 'First'));
      providersHost.register(createProvider('keep-me', 'metadata', 'Keep'));
      useProvidersStore.setState({ active: { metadata: 'keep-me' } });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.metadata).toBe('keep-me');
    });

    it('leaves a kind untouched when no providers of that kind are registered', () => {
      useProvidersStore.setState({ active: { metadata: 'ghost' } });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.metadata).toBe('ghost');
    });

    it('keeps an explicit streaming choice when active metadata declares a pair', () => {
      const paired = {
        id: 'meta-paired',
        kind: 'metadata',
        name: 'Paired Meta',
        streamingProviderId: 'stream-a',
      } as MetadataProvider;
      providersHost.register(paired);
      providersHost.register(createProvider('stream-a', 'streaming', 'A'));
      providersHost.register(createProvider('stream-b', 'streaming', 'B'));
      useProvidersStore.setState({
        active: { metadata: 'meta-paired', streaming: 'stream-b' },
      });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe('stream-b');
    });

    it('pairs streaming when metadata declares a pair and no streaming is selected', () => {
      const paired = {
        id: 'meta-paired',
        kind: 'metadata',
        name: 'Paired Meta',
        streamingProviderId: 'stream-a',
      } as MetadataProvider;
      providersHost.register(paired);
      providersHost.register(createProvider('stream-a', 'streaming', 'A'));
      providersHost.register(createProvider('stream-b', 'streaming', 'B'));
      useProvidersStore.setState({
        active: { metadata: 'meta-paired' },
      });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe('stream-a');
    });

    it('keeps monochrome when a metadata provider declares another streamer', () => {
      const paired = {
        id: 'soundcloud',
        kind: 'metadata',
        name: 'SoundCloud',
        streamingProviderId: 'soundcloud-stream',
      } as MetadataProvider;
      providersHost.register(paired);
      providersHost.register(
        createProvider('soundcloud-stream', 'streaming', 'SoundCloud'),
      );
      providersHost.register(
        createProvider('sonarium-monochrome', 'streaming', 'Monochrome'),
      );
      useProvidersStore.setState({
        active: {
          metadata: 'soundcloud',
          streaming: 'sonarium-monochrome',
        },
      });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe(
        'sonarium-monochrome',
      );
    });

    it('does not touch streaming when the active metadata has no pair', () => {
      providersHost.register(createProvider('meta', 'metadata', 'Meta'));
      providersHost.register(createProvider('stream-a', 'streaming', 'A'));
      providersHost.register(createProvider('stream-b', 'streaming', 'B'));
      useProvidersStore.setState({
        active: { metadata: 'meta', streaming: 'stream-b' },
      });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe('stream-b');
    });

    it('does not let metadata pairing displace the preferred streaming provider', () => {
      const paired = {
        id: 'soundcloud',
        kind: 'metadata',
        name: 'SoundCloud',
        streamingProviderId: 'soundcloud-stream',
      } as MetadataProvider;
      providersHost.register(createProvider('youtube', 'streaming', 'YouTube'));
      providersHost.register(
        createProvider('soundcloud-stream', 'streaming', 'SoundCloud'),
      );
      providersHost.register(paired);

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe('youtube');
    });

    it('returns to monochrome after a late store load clears the auto selection', () => {
      providersHost.register(
        createProvider('soundcloud-stream', 'streaming', 'SoundCloud'),
      );
      providersHost.register(
        createProvider('sonarium-monochrome', 'streaming', 'Monochrome'),
      );
      // The persisted provider file can resolve after the first provider
      // registered and wipe the automatic choice.
      useProvidersStore.setState({ active: {} });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe(
        'sonarium-monochrome',
      );
    });

    it('moves the old downloaded Monochrome provider to the built-in one', () => {
      providersHost.register(
        createProvider('sonarium-monochrome', 'streaming', 'Monochrome'),
      );
      providersHost.register(
        createProvider('monochrome-stream', 'streaming', 'Monochrome'),
      );
      useProvidersStore.setState({
        active: { streaming: 'monochrome-stream' },
      });

      providersHost.resolveActiveOnBootstrap();

      expect(useProvidersStore.getState().active.streaming).toBe(
        'sonarium-monochrome',
      );
    });
  });
});
