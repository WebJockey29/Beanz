import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { openBeanzDb } from '../src/data/db';
import { createMachine } from '../src/data/repo';
import { DataProvider } from '../src/data/store';
import { SyncProvider } from '../src/lib/sync';
import { ToastProvider } from '../src/lib/toast';
import { BrewScreen } from '../src/screens/BrewScreen';
import { OnboardingScreen } from '../src/screens/OnboardingScreen';

/**
 * Bug 2 (docs/TEST_REPORT.md): a second device must not be sent to onboarding before its first
 * sync has pulled the account's machine, and must leave onboarding if a machine syncs down.
 * The network is a stub: the "pull" is simulated by writing the machine into IndexedDB while
 * the request is in flight, then the request fails, which settles the first sync.
 */
const BE = { name: 'Barista Express', scaleMin: 1, scaleMax: 16 };

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function renderApp(dbName: string, path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DataProvider dbName={dbName}>
        <SyncProvider>
          <ToastProvider>
            <Where />
            <Routes>
              <Route path="/welcome" element={<OnboardingScreen />} />
              <Route path="/" element={<BrewScreen />} />
            </Routes>
          </ToastProvider>
        </SyncProvider>
      </DataProvider>
    </MemoryRouter>,
  );
}

let n = 0;
let release: (() => void)[] = [];
const fail = () => new Response(JSON.stringify({ error: { code: 'unavailable', message: 'down' } }), { status: 503, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  release = [];
  // Every request waits until the test releases it, then fails (503).
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((resolve) => release.push(() => resolve(fail())))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const flush = async () => {
  await act(async () => {
    for (const r of release.splice(0)) r();
    await new Promise((r) => setTimeout(r, 50));
  });
};

describe('first sync gates onboarding (bug 2)', () => {
  it('an empty store waits for the first sync, then shows Brew for the machine it pulled', async () => {
    const name = `first-sync-${++n}`;
    renderApp(name);
    expect(await screen.findByTestId('brew-checking-account')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/');

    // The pull lands (machine written locally), then the round finishes.
    const db = await openBeanzDb(name);
    await createMachine(db, BE);
    await flush();

    expect(await screen.findByTestId('recommendation')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
  });

  it('an empty store with an empty account goes to onboarding once the first sync settles', async () => {
    renderApp(`first-sync-${++n}`);
    expect(await screen.findByTestId('brew-checking-account')).toBeInTheDocument();
    await flush();
    expect(await screen.findByTestId('onboarding-next')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/welcome');
  });

  it('leaves /welcome when a machine syncs down, instead of offering to add a duplicate', async () => {
    const name = `first-sync-${++n}`;
    renderApp(name, '/welcome');
    expect(await screen.findByTestId('onboarding-next')).toBeInTheDocument();
    await flush();
    expect(screen.getByTestId('where')).toHaveTextContent('/welcome');

    const db = await openBeanzDb(name);
    await createMachine(db, BE);
    // Next sync round (e.g. coming back online) reloads the store with the synced machine.
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await new Promise((r) => setTimeout(r, 20));
    });
    await flush();

    expect(await screen.findByTestId('recommendation')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
  });
});
