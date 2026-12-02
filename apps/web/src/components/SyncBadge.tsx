import { lazy, Suspense, useState } from 'react';
import { useOptionalData } from '../data/store';
import { useSync, type SyncPhase } from '../lib/sync';
import { Icon, type IconName } from './Icon';

const copy: Record<SyncPhase, { icon: IconName; label: (n: number) => string; tone: string }> = {
  synced: { icon: 'cloud', label: () => 'Saved', tone: 'quiet' },
  pending: { icon: 'cloud', label: (n) => `${n} to sync`, tone: 'quiet' },
  syncing: { icon: 'sync', label: () => 'Syncing', tone: 'quiet' },
  offline: { icon: 'cloudOff', label: (n) => (n ? `Offline · ${n} on phone` : 'Offline'), tone: 'warn' },
  error: { icon: 'alert', label: (n) => `${n} not synced`, tone: 'danger' },
  locked: { icon: 'key', label: () => 'Enter code', tone: 'warn' },
};

/** Loaded on first tap (Radix Dialog stays out of the entry chunk). */
const SyncProblemsSheet = lazy(() => import('./SyncProblemsSheet').then((m) => ({ default: m.SyncProblemsSheet })));

/** Compact sync status in the screen header. Full detail is in its accessible label. */
export function SyncBadge() {
  const { phase, pending, flagged } = useSync();
  const ctx = useOptionalData();
  const [sheet, setSheet] = useState(false);
  const c = copy[phase];
  // Refused changes: the summary lives here, the detail on each record (and in the sheet).
  if (phase === 'error' && flagged > 0 && ctx)
    return (
      <>
        <button
          type="button"
          className="sync-badge sync-badge--danger sync-badge--action"
          data-testid="sync-status"
          data-phase={phase}
          data-flagged={flagged}
          onClick={() => setSheet(true)}
        >
          <Icon name="alert" size={16} />
          <span aria-hidden="true">{flagged} to fix</span>
          <span className="visually-hidden">
            {flagged} change{flagged === 1 ? '' : 's'} couldn't be saved to your account. Show {flagged === 1 ? 'it' : 'them'}.
          </span>
        </button>
        {sheet && (
          <Suspense fallback={null}>
            <SyncProblemsSheet open={sheet} onOpenChange={setSheet} />
          </Suspense>
        )}
      </>
    );
  const long =
    phase === 'locked'
      ? `Syncing is paused: Beanz needs your access code. ${pending ? `${pending} change${pending === 1 ? ' is' : 's are'} saved on this phone.` : ''}`.trim()
      : phase === 'offline'
      ? `You're offline. ${pending} change${pending === 1 ? ' is' : 's are'} saved on this phone and will sync when you're back online.`
      : phase === 'error'
        ? `${pending} change${pending === 1 ? '' : 's'} could not sync. They are safe on this phone; Beanz will retry.`
        : phase === 'synced'
          ? 'All changes saved and synced.'
          : `${pending} change${pending === 1 ? '' : 's'} waiting to sync.`;
  if (phase === 'locked' && ctx)
    return (
      <button
        type="button"
        className={`sync-badge sync-badge--${c.tone} sync-badge--action`}
        data-testid="sync-status"
        data-phase={phase}
        onClick={ctx.actions.openAccessSheet}
      >
        <Icon name={c.icon} size={16} />
        <span aria-hidden="true">{c.label(pending)}</span>
        <span className="visually-hidden">{long}</span>
      </button>
    );
  return (
    <span className={`sync-badge sync-badge--${c.tone}`} data-testid="sync-status" data-phase={phase} title={long}>
      <Icon name={c.icon} size={16} />
      <span aria-hidden="true">{c.label(pending)}</span>
      <span className="visually-hidden">{long}</span>
    </span>
  );
}
