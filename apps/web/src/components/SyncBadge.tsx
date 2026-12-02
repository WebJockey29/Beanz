import { useSync, type SyncPhase } from '../lib/sync';
import { Icon, type IconName } from './Icon';

const copy: Record<SyncPhase, { icon: IconName; label: (n: number) => string; tone: string }> = {
  synced: { icon: 'cloud', label: () => 'Saved', tone: 'quiet' },
  pending: { icon: 'cloud', label: (n) => `${n} to sync`, tone: 'quiet' },
  syncing: { icon: 'sync', label: () => 'Syncing', tone: 'quiet' },
  offline: { icon: 'cloudOff', label: (n) => (n ? `Offline · ${n} on phone` : 'Offline'), tone: 'warn' },
  error: { icon: 'alert', label: (n) => `${n} not synced`, tone: 'danger' },
};

/** Compact sync status in the screen header. Full detail is in its accessible label. */
export function SyncBadge() {
  const { phase, pending } = useSync();
  const c = copy[phase];
  const long =
    phase === 'offline'
      ? `You're offline. ${pending} change${pending === 1 ? ' is' : 's are'} saved on this phone and will sync when you're back online.`
      : phase === 'error'
        ? `${pending} change${pending === 1 ? '' : 's'} could not sync. They are safe on this phone; Beanz will retry.`
        : phase === 'synced'
          ? 'All changes saved and synced.'
          : `${pending} change${pending === 1 ? '' : 's'} waiting to sync.`;
  return (
    <span className={`sync-badge sync-badge--${c.tone}`} data-testid="sync-status" data-phase={phase} title={long}>
      <Icon name={c.icon} size={16} />
      <span aria-hidden="true">{c.label(pending)}</span>
      <span className="visually-hidden">{long}</span>
    </span>
  );
}
