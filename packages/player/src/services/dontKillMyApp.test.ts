import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setSetting } from '../stores/settingsStore';
import {
  loadDontKillMyAppGuide,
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

  it('sanitizes guide html and replaces the app placeholder', () => {
    const html = sanitizeDkmaHtml(
      '<h3>App locking</h3><p>Lock Sonarium</p><script>alert(1)</script><img src=x onerror=alert(1)><a href="https://example.com" onclick="bad()">read</a><a href="javascript:alert(1)">bad</a>',
    );
    expect(html).toContain('<h3>App locking</h3>');
    expect(html).toContain('https://example.com');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<script');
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
