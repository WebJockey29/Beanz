import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';

type Props = {
  trigger: ReactNode;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  testid: string;
  /** `primary` for a confirm that loses nothing (e.g. finishing a bag). */
  tone?: 'danger' | 'primary';
};

/** Destructive confirmation as a bottom sheet (Radix Dialog: focus trap, Esc, scroll lock). */
export function ConfirmDialog({ trigger, title, body, confirmLabel, onConfirm, testid, tone = 'danger' }: Props) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="sheet-overlay" />
        <Dialog.Content className="sheet" data-testid={testid}>
          <Dialog.Title className="sheet__title">{title}</Dialog.Title>
          <Dialog.Description className="sheet__body">{body}</Dialog.Description>
          <div className="sheet__actions">
            <Dialog.Close asChild>
              <button type="button" className={`button button--${tone}`} data-testid={`${testid}-confirm`} onClick={onConfirm}>
                {confirmLabel}
              </button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <button type="button" className="button button--secondary" data-testid={`${testid}-cancel`}>
                Cancel
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
