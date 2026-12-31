import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import {
  clearDontKillMyAppMemoryCache,
  deviceManufacturer,
  dkmaPageUrl,
  dkmaSlug,
  hasDontKillMyAppVendor,
  loadDontKillMyAppGuide,
  localDontKillMyAppGuide,
  sanitizeDkmaHtml,
  vendorSlug,
} from './dontKillMyApp';
import { STRICT_OFFLINE_SETTING_ID } from './privacyGuard';

const { fetch } = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('./httpHost', () => ({ httpHost: { fetch } }));

const guideBody = JSON.stringify({
  name: 'OnePlus',
  url: '/oneplus',
  award: 5,
  position: 3,
  user_solution:
    '<h3>App locking</h3><p>Lock [Your app] in recent apps.</p><script>alert(1)</script><a href="https://example.com/x" onclick="bad()">read</a><a href="javascript:alert(1)">bad</a>',
});

beforeEach(async () => {
  fetch.mockReset();
  localStorage.clear();
  clearDontKillMyAppMemoryCache();
  await setSetting(STRICT_OFFLINE_SETTING_ID, false);
});

afterEach(async () => {
  await setSetting(STRICT_OFFLINE_SETTING_ID, false);
});

describe('dontKillMyApp', () => {
  it('builds the vendor slug from the manufacturer', () => {
    expect(vendorSlug('OnePlus')).toBe('oneplus');
    expect(vendorSlug('HUAWEI')).toBe('huawei');
    expect(vendorSlug('Sony Ericsson')).toBe('sony-ericsson');
  });

  it('maps xiaomi family brands to the xiaomi guide', () => {
    expect(dkmaSlug('Xiaomi')).toBe('xiaomi');
    expect(dkmaSlug('Redmi')).toBe('xiaomi');
    expect(dkmaSlug('POCO')).toBe('xiaomi');
    expect(localDontKillMyAppGuide('Samsung')).toBeNull();
    expect(localDontKillMyAppGuide('Redmi')?.offline).toBe(true);
  });

  it('serves local xiaomi steps in strict offline mode without fetching', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);

    const guide = await loadDontKillMyAppGuide('Xiaomi');

    expect(fetch).not.toHaveBeenCalled();
    expect(guide.offline).toBe(true);
    expect(guide.name).toBe('Xiaomi');
    expect(guide.userSolution).toContain('Autostart');
    expect(guide.userSolution).toContain('Battery saver');
  });

  it('falls back to local xiaomi steps when the guide request fails', async () => {
    fetch.mockRejectedValue(new Error('network unavailable'));

    const guide = await loadDontKillMyAppGuide('Redmi');

    expect(fetch).toHaveBeenCalledWith(
      'https://dontkillmyapp.com/api/v2/xiaomi.json',
      { method: 'GET' },
    );
    expect(guide.offline).toBe(true);
    expect(guide.userSolution).toContain('Recent apps');
  });

  it('sanitizes guide html and replaces the app placeholder', () => {
    const html = sanitizeDkmaHtml(
      '<h3>App locking</h3><p>Lock Sonarium</p><script>alert(1)</script><style>.x{color:red}</style><img src=x onerror=alert(1)><a href="https://example.com" onclick="bad()">read</a><a href="javascript:alert(1)">bad</a>',
    );
    expect(html).toContain('<h3>App locking</h3>');
    expect(html).toContain('https://example.com');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('color:red');
  });

  it('re-sanitizes cached guide html and drops expired or corrupt entries', async () => {
    const slug = vendorSlug('CachedVendor');
    const key = `sonarium.dkma.v2.${slug}`;
    localStorage.setItem(
      key,
      JSON.stringify({
        expiresAt: Date.now() + 60_000,
        guide: {
          name: 'CachedVendor',
          url: '/cached',
          award: null,
          position: null,
          userSolution:
            '<p>Keep [your app]</p><script>alert(1)</script><a href="https://ok.example/x" onclick="bad()">ok</a>',
        },
      }),
    );

    const guide = await loadDontKillMyAppGuide('CachedVendor');

    expect(fetch).not.toHaveBeenCalled();
    expect(guide.userSolution).toContain('<p>Keep [your app]</p>');
    expect(guide.userSolution).not.toContain('<script');
    expect(guide.userSolution).not.toContain('alert(1)');
    expect(guide.userSolution).not.toContain('onclick');

    const corruptSlug = vendorSlug('CorruptVendor');
    const corruptKey = `sonarium.dkma.v2.${corruptSlug}`;
    localStorage.setItem(corruptKey, '{not-json');
    fetch.mockResolvedValue({
      status: 200,
      headers: {},
      body: JSON.stringify({
        name: 'CorruptVendor',
        user_solution: '<p>ok</p>',
      }),
    });
    await loadDontKillMyAppGuide('CorruptVendor');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(corruptKey)).toContain('CorruptVendor');
  });

  it('rejects unknown vendors without fetching and tolerates bridge failures', () => {
    expect(hasDontKillMyAppVendor('unknown')).toBe(false);
    expect(hasDontKillMyAppVendor('***')).toBe(false);
    expect(hasDontKillMyAppVendor('OnePlus')).toBe(true);
    expect(dkmaPageUrl({ url: '//evil.example' } as never)).toBe(
      'https://dontkillmyapp.com?app=Sonarium',
    );
    const original = window.SonariumAndroid;
    window.SonariumAndroid = {
      getManufacturer: () => {
        throw new Error('bridge down');
      },
    };
    expect(deviceManufacturer()).toBe('unknown');
    window.SonariumAndroid = original;
  });

  it('rejects an unknown vendor before touching the network', async () => {
    await expect(loadDontKillMyAppGuide('unknown')).rejects.toThrow(
      /Unknown device vendor/,
    );
    await expect(loadDontKillMyAppGuide('   ')).rejects.toThrow(
      /Unknown device vendor/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fetches, sanitizes and caches the vendor guide', async () => {
    fetch.mockResolvedValue({ status: 200, headers: {}, body: guideBody });

    const guide = await loadDontKillMyAppGuide('OnePlus');

    expect(fetch).toHaveBeenCalledWith(
      'https://dontkillmyapp.com/api/v2/oneplus.json',
      { method: 'GET' },
    );
    expect(guide.name).toBe('OnePlus');
    expect(guide.userSolution).toContain('Lock Sonarium in recent apps');
    expect(guide.userSolution).not.toContain('<script');

    await loadDontKillMyAppGuide('OnePlus');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('respects strict offline mode', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);

    await expect(loadDontKillMyAppGuide('Samsung')).rejects.toThrow(
      /strict offline mode/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails cleanly for a vendor without a guide', async () => {
    fetch.mockResolvedValue({ status: 404, headers: {}, body: '' });

    await expect(loadDontKillMyAppGuide('SomeVendor')).rejects.toThrow(
      /no guide/,
    );
  });
});
