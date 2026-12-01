import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider, useToast } from '../src/lib/toast';

function SaveButton() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast.show({
          message: 'Shot saved',
          actionLabel: 'Undo',
          onAction: () => toast.show({ message: 'Shot removed' }),
        })
      }
    >
      Save shot
    </button>
  );
}

describe('ToastProvider', () => {
  it('shows a toast announced in a polite live region', async () => {
    render(
      <ToastProvider>
        <SaveButton />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save shot' }));
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('Shot saved');
  });

  it('keeps a toast shown by the action instead of dismissing it', async () => {
    render(
      <ToastProvider>
        <SaveButton />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save shot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByTestId('toast')).toHaveTextContent('Shot removed');
    expect(screen.queryByText('Shot saved')).not.toBeInTheDocument();
  });
});
