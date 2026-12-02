import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { AccessCodeSheet } from '../src/components/AccessCodeSheet';
import { SyncBadge } from '../src/components/SyncBadge';
import { checkAccessCode } from '../src/data/api';
import { DataProvider } from '../src/data/store';
import { ACCESS_TOKEN_KEY, authHeaders, captureTokenFromHash, getAccessToken, normalizeAccessCode, setAccessToken } from '../src/lib/access';
import { SyncProvider } from '../src/lib/sync';
import { ToastProvider } from '../src/lib/toast';

const GOOD = 'a'.repeat(40);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unauthorized = () => json(401, { error: { code: 'unauthorized', message: 'Invalid access token' } });
const EMPTY = { machines: [], beans: [], bags: [], shots: [] };

/** A token-mode server: health is open, everything else needs `Bearer GOOD`. */
function tokenServer() {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const auth = new Headers(init?.headers).get('authorization');
    if (url.endsWith('/api/health')) return json(200, { status: 'ok', version: '1', db: 'pglite', visionMode: 'mock', time: new Date().toISOString() });
    if (auth !== `Bearer ${GOOD}`) return unauthorized();
    if (url.endsWith('/api/machines')) return json(200, { items: [] });
    if (url.endsWith('/api/sync')) return json(200, { cursor: '1', hasMore: false, accepted: EMPTY, rejected: [], changes: EMPTY });
    return json(404, { error: { code: 'not_found', message: 'nope' } });
  });
  return { fetch, calls };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('access code helpers', () => {
  it('normalizes pasted codes, links and whitespace', () => {
    expect(normalizeAccessCode(`  ${GOOD}\n`)).toBe(GOOD);
    expect(normalizeAccessCode(`https://beanz.pages.dev/#token=${GOOD}`)).toBe(GOOD);
    expect(normalizeAccessCode('abc def')).toBe('abcdef');
    expect(normalizeAccessCode('   ')).toBe('');
  });

  it('captures #token= from the URL, saves it and strips the hash', () => {
    const replaceState = vi.fn();
    expect(captureTokenFromHash({ hash: `#token=${GOOD}`, pathname: '/machines', search: '?x=1' }, { replaceState })).toBe(true);
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe(GOOD);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/machines?x=1');
    expect(authHeaders()).toEqual({ authorization: `Bearer ${GOOD}` });
  });

  it('ignores other hashes and sends no header without a code', () => {
    const replaceState = vi.fn();
    expect(captureTokenFromHash({ hash: '#main', pathname: '/', search: '' }, { replaceState })).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
    setAccessToken(null);
    expect(getAccessToken()).toBeNull();
    expect(authHeaders()).toEqual({});
  });

  it('checks a code: health first (offline vs wrong), then an authenticated read', async () => {
    const { fetch } = tokenServer();
    expect(await checkAccessCode(GOOD, fetch as typeof globalThis.fetch)).toEqual({ ok: true });
    expect(await checkAccessCode('nope', fetch as typeof globalThis.fetch)).toEqual({ ok: false, reason: 'invalid' });
    const down = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof globalThis.fetch;
    expect(await checkAccessCode(GOOD, down)).toEqual({ ok: false, reason: 'offline' });
  });
});

describe('access code sheet', () => {
  it('opens on a 401, rejects a wrong code, saves a good one and resumes syncing', async () => {
    const server = tokenServer();
    vi.stubGlobal('fetch', server.fetch);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <DataProvider dbName={`access-${Math.random()}`}>
          <SyncProvider>
            <ToastProvider>
              <SyncBadge />
              <AccessCodeSheet />
            </ToastProvider>
          </SyncProvider>
        </DataProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('access-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('sync-status')).toHaveAttribute('data-phase', 'locked');

    await user.type(screen.getByTestId('access-input'), 'wrong-code');
    await user.click(screen.getByTestId('access-save'));
    expect(await screen.findByTestId('access-error')).toHaveAttribute('data-reason', 'invalid');
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();

    await user.clear(screen.getByTestId('access-input'));
    await user.type(screen.getByTestId('access-input'), ` ${GOOD} `);
    await user.click(screen.getByTestId('access-save'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('access-sheet')).not.toBeInTheDocument();
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe(GOOD);
    expect(screen.getByTestId('sync-status')).not.toHaveAttribute('data-phase', 'locked');
    expect(server.calls.filter((u) => u.endsWith('/api/sync')).length).toBeGreaterThanOrEqual(2);
  });
});
