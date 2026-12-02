import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { getMeta, openBeanzDb, outboxKey, setMeta, type Db } from '../src/data/db';
import { createBean, createMachine, createShot, openBag } from '../src/data/repo';
import { DataProvider } from '../src/data/store';
import { SyncProvider } from '../src/lib/sync';
import { ToastProvider } from '../src/lib/toast';
import { BrewScreen } from '../src/screens/BrewScreen';
import { BeansScreen } from '../src/screens/BeansScreen';
import { BeanEditScreen } from '../src/screens/BeanEditScreen';
import { HistoryScreen } from '../src/screens/HistoryScreen';
import { isIosSafari, shouldShowInstallHint } from '../src/lib/install';

const BE = { name: 'Barista Express', scaleMin: 1, scaleMax: 16 };
let n = 0;
/** Per-test answers for GET /api/<entity>/<id>; everything else fails like a server that is down. */
let getAnswer: (url: string) => Response | null = () => null;

beforeEach(() => {
  getAnswer = () => null;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const r = method === 'GET' ? getAnswer(url) : null;
      return r ? Promise.resolve(r) : Promise.reject(new TypeError('Failed to fetch'));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function seed() {
  const name = `phase5-${++n}`;
  const db = await openBeanzDb(name);
  const m = await createMachine(db, BE);
  await setMeta(db, 'activeMachineId', m.id);
  const bean = await createBean(db, { name: 'Ethiopia Guji', roastLevel: 'light', source: 'scan', extractionConfidence: { name: 0.9 } });
  const bag = await openBag(db, bean.id, m.id);
  await setMeta(db, 'currentBags', { [m.id]: bag.id });
  const shot = await createShot(db, { bagId: bag.id, machineId: m.id, grindSetting: 6, doseG: 18, yieldG: 36, timeS: 27, feedbackTags: [], rating: null, notes: null, predictedSetting: 6, predictedTime: 27 });
  return { name, db, m, bean, bag, shot };
}

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function renderAt(dbName: string, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DataProvider dbName={dbName}>
        <SyncProvider>
          <ToastProvider>
            <Where />
            <Routes>
              <Route path="/" element={<BrewScreen />} />
              <Route path="/beans" element={<BeansScreen />} />
              <Route path="/beans/:id" element={<BeanEditScreen />} />
              <Route path="/history" element={<HistoryScreen />} />
            </Routes>
          </ToastProvider>
        </SyncProvider>
      </DataProvider>
    </MemoryRouter>,
  );
}

describe('edit a bean', () => {
  it('Beans → edit → prefilled form → save writes the bean through the outbox, keeping source and scan confidence', async () => {
    const { name, db, bean } = await seed();
    await db.delete('outbox', outboxKey('beans', bean.id));
    const user = userEvent.setup();
    renderAt(name, '/beans');
    await user.click(await screen.findByTestId(`bean-edit-${bean.id}`));
    expect(screen.getByTestId('where')).toHaveTextContent(`/beans/${bean.id}`);
    const nameInput = await screen.findByTestId('bean-name');
    expect(nameInput).toHaveValue('Ethiopia Guji');
    expect(screen.getByTestId('bean-roast-level')).toHaveValue('light');
    expect(screen.queryByTestId('bean-flag-name')).not.toBeInTheDocument();

    await user.clear(nameInput);
    await user.type(nameInput, 'Guji Natural');
    await user.selectOptions(screen.getByTestId('bean-roast-level'), 'medium');
    await user.click(screen.getByTestId('bean-save'));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/beans$/));
    const saved = await db.get('beans', bean.id);
    expect(saved).toMatchObject({ name: 'Guji Natural', roastLevel: 'medium', source: 'scan', extractionConfidence: { name: 0.9 }, createdAt: bean.createdAt });
    expect(await db.get('outbox', outboxKey('beans', bean.id))).toBeTruthy();
    expect(await screen.findByTestId(`bean-row-${bean.id}`)).toHaveTextContent('Guji Natural');
  });

  it('an unknown id shows a not-found state', async () => {
    const { name } = await seed();
    renderAt(name, '/beans/00000000-0000-4000-8000-000000000000');
    expect(await screen.findByTestId('bean-edit-missing')).toBeInTheDocument();
  });
});

describe('finish a bag', () => {
  it('Brew → mark finished → asks for the next bag; another bag of the same opens a new one; finished bag stays in History', async () => {
    const { name, db, bag, bean, shot } = await seed();
    const user = userEvent.setup();
    const h0 = renderAt(name, '/');
    await user.click(await screen.findByTestId('brew-finish-bag'));
    await user.click(screen.getByTestId('brew-finish-dialog-confirm'));

    expect(await screen.findByTestId('brew-next-bag')).toHaveTextContent('Ethiopia Guji is finished');
    expect(screen.queryByTestId('shot-save')).not.toBeInTheDocument();
    expect(screen.getByTestId('brew-next-scan')).toHaveAttribute('href', '/beans/scan');
    expect(screen.getByTestId('brew-next-pick')).toHaveAttribute('href', '/beans');
    const finished = await db.get('bags', bag.id);
    expect(finished?.finishedAt).toBeTruthy();
    expect(await db.get('outbox', outboxKey('bags', bag.id))).toBeTruthy();

    await user.click(screen.getByTestId('brew-next-same'));
    await waitFor(() => expect(screen.queryByTestId('brew-next-bag')).not.toBeInTheDocument());
    const bags = (await db.getAll('bags')).filter((b) => b.beanId === bean.id);
    expect(bags).toHaveLength(2);
    const fresh = bags.find((b) => b.id !== bag.id)!;
    expect(fresh.finishedAt).toBeNull();
    expect(Object.values(await getMeta(db, 'currentBags'))).toEqual([fresh.id]);

    // The finished bag (and its shot) is still in History.
    h0.unmount();
    const h = renderAt(name, '/history');
    const section = await within(h.container).findByTestId(`history-bag-${bag.id}`);
    expect(section).toHaveTextContent('finished');
    expect(within(section).getByTestId(`shot-row-${shot.id}`)).toBeInTheDocument();
  });

  it('Undo in the toast reopens the bag', async () => {
    const { name, db, bag } = await seed();
    const user = userEvent.setup();
    renderAt(name, '/');
    await user.click(await screen.findByTestId('brew-finish-bag'));
    await user.click(screen.getByTestId('brew-finish-dialog-confirm'));
    await screen.findByTestId('brew-next-bag');
    await user.click(within(await screen.findByTestId('toast')).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByTestId('brew-next-bag')).not.toBeInTheDocument());
    expect((await db.get('bags', bag.id))?.finishedAt).toBeNull();
  });
});

describe('per-record sync problems', () => {
  async function flag(db: Db, entity: 'shots' | 'beans', id: string, code = 'validation_error') {
    await db.delete('outbox', outboxKey(entity, id));
    await setMeta(db, 'flagged', [{ entity, id, code, retryable: false, message: 'grindSetting is out of range', at: new Date().toISOString() }]);
  }

  it('shows the problem on the shot row, the count on the badge; Try again re-queues it', async () => {
    const { name, db, shot } = await seed();
    await flag(db, 'shots', shot.id);
    const user = userEvent.setup();
    renderAt(name, '/history');
    const problem = await screen.findByTestId(`record-problem-${shot.id}`);
    expect(problem).toHaveTextContent("Not saved to your account. The server didn't accept this shot: grindSetting is out of range.");
    expect(screen.getByTestId('sync-status')).toHaveAttribute('data-flagged', '1');
    expect(screen.getByTestId('sync-status')).toHaveTextContent('1 to fix');

    await user.click(screen.getByTestId(`record-problem-retry-${shot.id}`));
    await waitFor(() => expect(screen.queryByTestId(`record-problem-${shot.id}`)).not.toBeInTheDocument());
    expect(await getMeta(db, 'flagged')).toEqual([]);
    expect(await db.get('outbox', outboxKey('shots', shot.id))).toBeTruthy();
  });

  it('Discard my change takes the server copy back', async () => {
    const { name, db, bean } = await seed();
    await flag(db, 'beans', bean.id);
    const local = (await db.get('beans', bean.id))!;
    const serverCopy = { ...local, name: 'Server name', isDecaf: false, updatedAt: new Date().toISOString() };
    getAnswer = (url) => (url.endsWith(`/api/beans/${bean.id}`) ? json(serverCopy) : null);
    const user = userEvent.setup();
    renderAt(name, '/beans');
    await screen.findByTestId(`record-problem-${bean.id}`);
    await user.click(screen.getByTestId(`record-problem-discard-${bean.id}`));
    await user.click(screen.getByTestId('record-problem-discard-dialog-confirm'));
    await waitFor(() => expect(screen.queryByTestId(`record-problem-${bean.id}`)).not.toBeInTheDocument());
    expect((await db.get('beans', bean.id))?.name).toBe('Server name');
    expect(await db.get('outbox', outboxKey('beans', bean.id))).toBeUndefined();
    expect(await getMeta(db, 'flagged')).toEqual([]);
  });

  it('Discard removes a record the server never had (404); offline keeps everything', async () => {
    const { name, db, shot } = await seed();
    await flag(db, 'shots', shot.id);
    const user = userEvent.setup();
    renderAt(name, '/history');
    // Offline: nothing changes, a toast explains.
    await user.click(await screen.findByTestId(`record-problem-discard-${shot.id}`));
    await user.click(screen.getByTestId('record-problem-discard-dialog-confirm'));
    expect(await screen.findByTestId('toast')).toHaveTextContent("Can't reach Beanz right now");
    expect(await db.get('shots', shot.id)).toBeTruthy();
    expect(await getMeta(db, 'flagged')).toHaveLength(1);

    getAnswer = (url) => (url.includes(`/api/shots/${shot.id}`) ? json({ error: { code: 'not_found', message: 'nope' } }, 404) : null);
    await user.click(screen.getByTestId(`record-problem-discard-${shot.id}`));
    await user.click(screen.getByTestId('record-problem-discard-dialog-confirm'));
    await waitFor(() => expect(screen.queryByTestId(`shot-row-${shot.id}`)).not.toBeInTheDocument());
    expect(await db.get('shots', shot.id)).toBeUndefined();
    expect(await getMeta(db, 'flagged')).toEqual([]);
  });

  it('the badge opens a sheet listing every problem', async () => {
    const { name, db, shot } = await seed();
    await flag(db, 'shots', shot.id, 'forbidden');
    const user = userEvent.setup();
    renderAt(name, '/');
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveAttribute('data-flagged', '1'));
    await user.click(screen.getByTestId('sync-status'));
    const sheet = await screen.findByTestId('sync-problems', {}, { timeout: 4000 });
    expect(sheet).toHaveTextContent("1 change wasn't saved to your account");
    expect(sheet).toHaveTextContent('Shot at grind 6');
    expect(within(sheet).getByTestId(`record-problem-${shot.id}`)).toHaveTextContent('belongs to another account');
    expect(screen.queryByTestId('sync-flagged')).not.toBeInTheDocument();
  });
});

describe('install hint', () => {
  it('shows once: never-shown → yes; shown in this session → yes; shown in an earlier session or dismissed → no', () => {
    const base = { platform: 'prompt' as const, standalone: false };
    expect(shouldShowInstallHint({ ...base, stored: null, thisSession: null })).toBe(true);
    expect(shouldShowInstallHint({ ...base, stored: '123', thisSession: '123' })).toBe(true);
    expect(shouldShowInstallHint({ ...base, stored: '123', thisSession: null })).toBe(false);
    expect(shouldShowInstallHint({ ...base, stored: 'done', thisSession: 'done' })).toBe(false);
    expect(shouldShowInstallHint({ ...base, stored: null, thisSession: null, standalone: true })).toBe(false);
    expect(shouldShowInstallHint({ platform: null, stored: null, thisSession: null, standalone: false })).toBe(false);
  });

  it('detects iOS Safari, not in-app browsers or the installed app', () => {
    const safari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    expect(isIosSafari({ userAgent: safari, maxTouchPoints: 5 })).toBe(true);
    expect(isIosSafari({ userAgent: safari, maxTouchPoints: 5, standalone: true })).toBe(false);
    expect(isIosSafari({ userAgent: safari.replace('Version/18.0', 'CriOS/130.0'), maxTouchPoints: 5 })).toBe(false);
    expect(isIosSafari({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/130 Mobile Safari/537.36', maxTouchPoints: 5 })).toBe(false);
  });
});
