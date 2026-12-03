import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { errorOf, useTestApp } from './helpers';

const TOKEN = 'x'.repeat(24) + '-owner-token-0123456789';

describe('AUTH_MODE=token (single owner on a public URL)', () => {
  const t = useTestApp({ authMode: 'token', appAccessToken: TOKEN, corsOrigins: ['https://beanz.pages.dev'] });

  it('rejects requests without or with a wrong token', async () => {
    const none = await t.app.request('/api/machines');
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain('Bearer');
    expect(await errorOf(none)).toMatchObject({ code: 'unauthorized', message: 'Missing access token' });

    const wrong = await t.app.request('/api/sync', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}x`, 'content-type': 'application/json' },
      body: JSON.stringify({ cursor: null }),
    });
    expect(wrong.status).toBe(401);
    expect((await errorOf(wrong)).message).toBe('Invalid access token');
  });

  it('accepts the owner token', async () => {
    const res = await t.app.request('/api/machines', { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(200);
  });

  it('keeps health public and answers CORS preflights without a token', async () => {
    expect((await t.app.request('/api/health')).status).toBe(200);
    const pre = await t.app.request('/api/sync', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://beanz.pages.dev',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://beanz.pages.dev');
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization');
  });

  it('401s carry CORS headers so the browser can read them', async () => {
    const res = await t.app.request('/api/machines', { headers: { origin: 'https://beanz.pages.dev' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://beanz.pages.dev');
  });
});

describe('config', () => {
  it('requires a long APP_ACCESS_TOKEN in token mode', () => {
    expect(() => loadConfig({ AUTH_MODE: 'token' })).toThrow(/APP_ACCESS_TOKEN/);
    expect(() => loadConfig({ AUTH_MODE: 'token', APP_ACCESS_TOKEN: 'short' })).toThrow(/at least 32/);
    expect(loadConfig({ AUTH_MODE: 'token', APP_ACCESS_TOKEN: TOKEN }).authMode).toBe('token');
  });
});
