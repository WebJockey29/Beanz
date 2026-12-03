import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { openBeanzDb, outboxKey, setMeta } from '../src/data/db';
import { createBean, createMachine, createShot, openBag } from '../src/data/repo';
import { DataProvider } from '../src/data/store';
import { SyncProvider } from '../src/lib/sync';
import { ToastProvider } from '../src/lib/toast';
import { HistoryScreen } from '../src/screens/HistoryScreen';

/** Deleting a shot from History: confirm sheet → soft delete through the outbox → row gone. */
const BE = { name: 'Barista Express', scaleMin: 1, scaleMax: 16 };
let n = 0;

beforeEach(() => {
  // Offline server: sync fails, so the outbox entry stays put for the assertions.
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
});
afterEach(() => vi.unstubAllGlobals());

async function seed(name: string) {
  const db = await openBeanzDb(name);
  const m = await createMachine(db, BE);
  await setMeta(db, 'activeMachineId', m.id);
  const bean = await createBean(db, { name: 'Test bean', roastLevel: 'medium' });
  const bag = await openBag(db, bean.id, m.id);
  const shot = (grindSetting: number) =>
    createShot(db, { bagId: bag.id, machineId: m.id, grindSetting, doseG: 18, yieldG: 36, timeS: 27, feedbackTags: [], rating: null, notes: null, predictedSetting: 5, predictedTime: 27 });
  const keep = await shot(5);
  const gone = await shot(6);
  return { db, keep, gone };
}

function renderHistory(dbName: string) {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <DataProvider dbName={dbName}>
        <SyncProvider>
          <ToastProvider>
            <HistoryScreen />
          </ToastProvider>
        </SyncProvider>
      </DataProvider>
    </MemoryRouter>,
  );
}

describe('History: delete a shot', () => {
  it('cancel keeps the shot; confirm soft-deletes it via the outbox and removes the row', async () => {
    const name = `shot-delete-${++n}`;
    const { db, keep, gone } = await seed(name);
    const user = userEvent.setup();
    renderHistory(name);

    await user.click(await screen.findByTestId(`shot-delete-${gone.id}`));
    expect(screen.getByTestId('shot-delete-dialog')).toHaveTextContent('Delete this shot?');
    await user.click(screen.getByTestId('shot-delete-dialog-cancel'));
    expect(screen.queryByTestId('shot-delete-dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId(`shot-row-${gone.id}`)).toBeInTheDocument();
    expect((await db.get('shots', gone.id))?.deletedAt).toBeNull();

    await user.click(screen.getByTestId(`shot-delete-${gone.id}`));
    await user.click(screen.getByTestId('shot-delete-dialog-confirm'));
    await waitFor(() => expect(screen.queryByTestId(`shot-row-${gone.id}`)).not.toBeInTheDocument());
    expect(screen.getByTestId(`shot-row-${keep.id}`)).toBeInTheDocument();
    expect(await screen.findByTestId('toast')).toHaveTextContent('Shot deleted');

    // A tombstone, not a hard delete, queued for sync (CONTRACTS §4).
    const tomb = await db.get('shots', gone.id);
    expect(tomb?.deletedAt).toBeTruthy();
    expect(tomb?.grindSetting).toBe(6);
    expect(await db.get('outbox', outboxKey('shots', gone.id))).toBeTruthy();
    expect((await db.get('shots', keep.id))?.deletedAt).toBeNull();
  });
});
