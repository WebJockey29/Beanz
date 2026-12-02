import { useState } from 'react';
import type { EntityName } from '@beanz/shared';
import type { FlaggedRejection } from '../data/db';
import { useActions } from '../data/store';
import { useToast } from '../lib/toast';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

const NOUN: Record<string, string> = { machines: 'machine', beans: 'bean', bags: 'bag', shots: 'shot' };

/** Plain-language reason for a non-retryable sync rejection (CONTRACTS §4). */
export function problemReason(p: Pick<FlaggedRejection, 'code' | 'message' | 'entity'>): string {
  const noun = NOUN[p.entity] ?? 'record';
  switch (p.code) {
    case 'validation_error':
      return `The server didn't accept this ${noun}: ${p.message.replace(/\.$/, '')}.`;
    case 'forbidden':
      return `This ${noun} belongs to another account.`;
    case 'missing_reference':
      return `Its bean, bag or machine never reached your account.`;
    default:
      return p.message;
  }
}

/**
 * A change the server refused, shown on the record it belongs to: the reason, "Try again" (queue
 * it again) and "Discard my change" (take the server's copy back). The badge keeps the count.
 */
export function RecordProblem({ problem, compact = false }: { problem: FlaggedRejection; compact?: boolean }) {
  const actions = useActions();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { entity, id } = problem;
  const noun = NOUN[entity] ?? 'record';

  const retry = async () => {
    setBusy(true);
    try {
      await actions.retryFlagged(entity as EntityName, id);
      toast.show({ message: `Sending the ${noun} again` });
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    setBusy(true);
    try {
      await actions.discardFlagged(entity as EntityName, id);
      toast.show({ message: 'Your change was discarded' });
    } catch {
      toast.show({ message: "Can't reach Beanz right now. Your change is still on this phone; try again when you're online." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`record-problem${compact ? ' record-problem--compact' : ''}`} role="group" aria-label={`Sync problem with this ${noun}`} data-testid={`record-problem-${id}`} data-code={problem.code}>
      <p className="record-problem__text">
        <Icon name="alert" size={16} />
        <span>
          <strong>Not saved to your account.</strong> {problemReason(problem)}
        </span>
      </p>
      <div className="record-problem__actions">
        <button type="button" className="button button--secondary button--sm" disabled={busy} onClick={() => void retry()} data-testid={`record-problem-retry-${id}`}>
          Try again
        </button>
        <ConfirmDialog
          testid="record-problem-discard-dialog"
          title="Discard your change?"
          body={`Beanz puts back the ${noun} as it is in your account${entity === 'shots' ? ' and updates the recommendation' : ''}. If your account never had it, it is removed from this phone.`}
          confirmLabel="Discard my change"
          onConfirm={() => void discard()}
          trigger={
            <button type="button" className="button button--danger-quiet button--sm" disabled={busy} data-testid={`record-problem-discard-${id}`}>
              Discard my change
            </button>
          }
        />
      </div>
    </div>
  );
}
