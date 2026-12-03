import * as Dialog from '@radix-ui/react-dialog';
import type { FlaggedRejection } from '../data/db';
import { useData } from '../data/store';
import { formatDay, formatSetting } from '../lib/format';
import { RecordProblem } from './RecordProblem';

/** Which record a problem is about, in words ("Shot at 5.5, 2 Dec", "Ethiopia Guji"). */
function useDescribe() {
  const data = useData();
  return (p: FlaggedRejection) => {
    const beanName = (id: string | undefined) => data.beans.find((b) => b.id === id)?.name;
    switch (p.entity) {
      case 'machines':
        return data.machines.find((m) => m.id === p.id)?.name ?? 'A machine';
      case 'beans':
        return beanName(p.id) ?? 'A bean';
      case 'bags': {
        const bag = data.bags.find((b) => b.id === p.id);
        return `Bag of ${beanName(bag?.beanId) ?? 'beans'}`;
      }
      case 'shots': {
        const shot = data.shots.find((s) => s.id === p.id);
        const machine = data.machines.find((m) => m.id === shot?.machineId);
        return shot ? `Shot at grind ${formatSetting(shot.grindSetting, machine?.step ?? 1)}, ${formatDay(shot.pulledAt)}` : 'A deleted shot';
      }
      default:
        return 'A change';
    }
  };
}

/** The sync badge's summary: every change the server refused, each with its own actions. */
export function SyncProblemsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const flagged = useData().meta.flagged;
  const describe = useDescribe();
  // One entry per record (the latest rejection).
  const latest = [...new Map(flagged.map((f) => [`${f.entity}:${f.id}`, f])).values()];
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="sheet-overlay" />
        <Dialog.Content className="sheet sheet--scroll" data-testid="sync-problems">
          <Dialog.Title className="sheet__title">
            {latest.length === 1 ? "1 change wasn't saved to your account" : `${latest.length} changes weren't saved to your account`}
          </Dialog.Title>
          <Dialog.Description className="sheet__body">They are still on this phone. Send each one again, or discard it to keep what your account has.</Dialog.Description>
          {latest.length === 0 ? (
            <p className="sheet__body" data-testid="sync-problems-empty">
              All sorted.
            </p>
          ) : (
            <ul className="problem-list">
              {latest.map((p) => (
                <li key={`${p.entity}:${p.id}`}>
                  <p className="problem-list__title">{describe(p)}</p>
                  <RecordProblem problem={p} compact />
                </li>
              ))}
            </ul>
          )}
          <div className="sheet__actions">
            <Dialog.Close asChild>
              <button type="button" className="button button--secondary" data-testid="sync-problems-close">
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
