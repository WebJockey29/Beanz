import { describe, expect, it } from 'vitest';
import { errorOf, useTestApp } from './helpers';

describe('GET /api/health', () => {
  const t = useTestApp();

  it('reports ok with db and vision mode', async () => {
    const res = await t.app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', db: 'pglite', visionMode: 'mock' });
  });

  it('typed client parses the response', async () => {
    expect((await t.api.health()).status).toBe('ok');
  });

  it('unknown routes return the error shape', async () => {
    const res = await t.app.request('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: 'No route for GET /api/nope' } });
  });

  it('allows CORS from the configured dev origin', async () => {
    const res = await t.app.request('/api/health', { headers: { origin: 'http://localhost:5173' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const other = await t.app.request('/api/health', { headers: { origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });
});
