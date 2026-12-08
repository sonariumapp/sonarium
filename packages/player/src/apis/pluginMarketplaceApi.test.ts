import { REGISTRY_PUBLIC_KEY } from '../services/plugins/registrySigning';
import { FetchMock } from '../test/mocks/fetch';
import { pluginMarketplaceApi } from './pluginMarketplaceApi';

const signed = (publicKey = REGISTRY_PUBLIC_KEY) => ({
  algorithm: 'ed25519',
  keyId: 'test-key',
  publicKey,
  sha256: '0'.repeat(64),
  signature: '0'.repeat(128),
});

const registry = (plugins: unknown[]) => ({ version: 1, plugins });

describe('pluginMarketplaceApi', () => {
  beforeEach(() => {
    FetchMock.init();
  });

  afterEach(() => {
    FetchMock.reset();
  });

  it('reads registry-declared icons', async () => {
    FetchMock.get('/plugins.json.sig', signed());
    FetchMock.get(
      '/plugins.json',
      registry([
        {
          id: 'nuclear-plugin-monochrome',
          name: 'Monochrome',
          description: 'Metadata and lossless streaming from Monochrome',
          author: 'nukeop',
          repo: 'NuclearPlayer/nuclear-plugin-monochrome',
          icon: {
            type: 'link',
            link: 'https://example.com/monochrome.png',
          },
          categories: ['metadata'],
          addedAt: '2026-11-19T00:00:00Z',
        },
      ]),
    );

    const [plugin] = await pluginMarketplaceApi.getPlugins();

    expect(plugin?.icon).toEqual({
      type: 'link',
      link: 'https://example.com/monochrome.png',
    });
  });

  it('accepts registry entries without an icon', async () => {
    FetchMock.get('/plugins.json.sig', signed());
    FetchMock.get(
      '/plugins.json',
      registry([
        {
          id: 'nuclear-plugin-test',
          name: 'Test',
          description: 'Test plugin',
          author: 'tester',
          repo: 'tester/test',
          categories: ['other'],
          addedAt: '2026-11-19T00:00:00Z',
        },
      ]),
    );

    const [plugin] = await pluginMarketplaceApi.getPlugins();

    expect(plugin?.icon).toBeUndefined();
  });

  it('refuses a registry signed by an unknown key', async () => {
    FetchMock.get('/plugins.json.sig', signed('11'.repeat(32)));
    FetchMock.get('/plugins.json', registry([]));

    await expect(pluginMarketplaceApi.getPlugins()).rejects.toThrow(
      'unknown key',
    );
  });

  it('refuses a registry with a malformed signature record', async () => {
    FetchMock.get('/plugins.json.sig', { algorithm: 'ed25519' });
    FetchMock.get('/plugins.json', registry([]));

    await expect(pluginMarketplaceApi.getPlugins()).rejects.toThrow(
      'signature is malformed',
    );
  });

  it('refuses a registry without a signature file', async () => {
    FetchMock.getError('/plugins.json.sig', 404);
    FetchMock.get('/plugins.json', registry([]));

    await expect(pluginMarketplaceApi.getPlugins()).rejects.toThrow();
  });
});
