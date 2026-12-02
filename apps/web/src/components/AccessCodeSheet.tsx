import * as Dialog from '@radix-ui/react-dialog';
import { useId, useState, type FormEvent } from 'react';
import { useAccess, useActions, useData } from '../data/store';
import { normalizeAccessCode } from '../lib/access';
import { useToast } from '../lib/toast';
import { Icon } from './Icon';

const ERRORS = {
  empty: 'Paste or type your access code first.',
  invalid: "That code doesn't match. Check you copied all of it, then try again.",
  offline: "Can't reach Beanz to check the code. Connect to the internet and try again.",
  server: 'Beanz is having trouble right now. Try again in a minute.',
} as const;

const canPaste = () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';

/**
 * "Enter access code" bottom sheet (CONTRACTS §5). Opens on the first 401, from the locked sync
 * badge and from Machines → This device. The code is checked against the server before it is
 * saved; local use keeps working while the sheet is closed.
 */
export function AccessCodeSheet() {
  const access = useAccess();
  const actions = useActions();
  const data = useData();
  const toast = useToast();
  const id = useId();
  const [value, setValue] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof typeof ERRORS | null>(null);
  const replacing = access.hasCode && !access.required;

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setValue(normalizeAccessCode(text));
        setError(null);
      }
    } catch {
      // Permission denied: the field still takes a long-press paste.
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const code = normalizeAccessCode(value);
    if (!code) return setError('empty');
    setBusy(true);
    setError(null);
    try {
      const result = await actions.saveAccessCode(code);
      if (result.ok) {
        setValue('');
        toast.show({ message: data.pending ? 'Access code saved. Syncing your changes' : 'Access code saved' });
      } else setError(result.reason);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={access.sheetOpen} onOpenChange={(open) => (open ? actions.openAccessSheet() : actions.closeAccessSheet())}>
      <Dialog.Portal>
        <Dialog.Overlay className="sheet-overlay" />
        <Dialog.Content className="sheet access-sheet" data-testid="access-sheet" aria-describedby={`${id}-body`}>
          <span className="access-sheet__mark" aria-hidden="true">
            <Icon name="key" size={28} />
          </span>
          <Dialog.Title className="sheet__title">{replacing ? 'Change access code' : 'Enter your access code'}</Dialog.Title>
          <p id={`${id}-body`} className="sheet__body">
            {replacing
              ? 'Paste the new code. Beanz checks it with your server before replacing the old one.'
              : 'Your shots sync to your own Beanz server, which only answers devices that know its code. Paste it once and this phone stays connected.'}
          </p>
          <form className="access-sheet__form" onSubmit={submit} noValidate>
            <div className={`field${error ? ' has-error' : ''}`}>
              <label htmlFor={`${id}-code`} className="field__label">
                Access code
              </label>
              <div className="field__control access-sheet__control">
                <input
                  id={`${id}-code`}
                  name="password"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  placeholder="Paste your code"
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    if (error) setError(null);
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={`${id}-${error ? 'err' : 'hint'}`}
                  data-testid="access-input"
                />
                <button type="button" className="access-sheet__toggle" onClick={() => setShow((s) => !s)} aria-pressed={show} data-testid="access-show">
                  {show ? 'Hide' : 'Show'}
                </button>
              </div>
              {error ? (
                <p id={`${id}-err`} className="field__error" role="alert" data-testid="access-error" data-reason={error}>
                  {ERRORS[error]}
                </p>
              ) : (
                <p id={`${id}-hint`} className="field__hint">
                  The long code saved in your password manager as “Beanz access token”. Pasting the whole setup link works too.
                </p>
              )}
            </div>
            {canPaste() && (
              <button type="button" className="button button--secondary button--block" onClick={paste} data-testid="access-paste">
                Paste from clipboard
              </button>
            )}
            <div className="sheet__actions access-sheet__actions">
              <button type="submit" className="button button--primary button--block" disabled={busy} aria-busy={busy} data-testid="access-save">
                {busy ? 'Checking code…' : 'Save and sync'}
              </button>
              <Dialog.Close asChild>
                <button type="button" className="button button--quiet button--block" data-testid="access-cancel">
                  Not now
                </button>
              </Dialog.Close>
            </div>
          </form>
          {!replacing && (
            <p className="access-sheet__foot">
              {data.pending
                ? `Until then, your ${data.pending} change${data.pending === 1 ? ' stays' : 's stay'} safely on this phone.`
                : 'You can keep using Beanz meanwhile. Anything you log stays on this phone until it syncs.'}
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
