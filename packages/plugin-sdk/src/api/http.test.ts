import { HttpAPI } from './http';

describe('HttpAPI', () => {
  it('supports standard response helpers and legacy response.body strings', async () => {
    const api = new HttpAPI({
      fetch: async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: '{"ok":true}',
      }),
    });

    const response = await api.fetch('https://example.com/music');

    expect(response.status).toBe(200);
    expect(response.body).toBe('{"ok":true}');
    expect(await response.text()).toBe('{"ok":true}');

    const jsonResponse = await api.fetch('https://example.com/music');
    await expect(jsonResponse.json()).resolves.toEqual({ ok: true });
  });
});
