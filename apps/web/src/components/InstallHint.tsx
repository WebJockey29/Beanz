import { useInstallHint } from '../lib/install';
import { Icon } from './Icon';

/** Quiet, dismissible "Install Beanz" card at the bottom of Brew (shown once). */
export function InstallHint() {
  const hint = useInstallHint();
  if (!hint.visible) return null;
  return (
    <aside className="install-hint" aria-labelledby="install-hint-title" data-testid="install-hint" data-platform={hint.platform}>
      <div className="install-hint__text">
        <h2 id="install-hint-title" className="install-hint__title">
          Keep Beanz on your home screen
        </h2>
        {hint.platform === 'ios' ? (
          <p className="install-hint__body">
            Tap <ShareGlyph /> <strong>Share</strong>, then <strong>Add to Home Screen</strong>. It opens full screen and works offline.
          </p>
        ) : (
          <p className="install-hint__body">It opens full screen, straight from your home screen, and works offline.</p>
        )}
      </div>
      <div className="install-hint__actions">
        {hint.platform === 'prompt' && (
          <button type="button" className="button button--secondary button--sm" onClick={() => void hint.install()} data-testid="install-hint-install">
            <Icon name="plus" size={18} />
            Install app
          </button>
        )}
        <button type="button" className="link-button" onClick={hint.dismiss} data-testid="install-hint-dismiss">
          {hint.platform === 'ios' ? 'Got it' : 'Not now'}
        </button>
      </div>
    </aside>
  );
}

/** iOS share icon, drawn inline so the instruction matches what is on screen. */
function ShareGlyph() {
  return (
    <svg className="install-hint__share" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Share icon">
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1" />
    </svg>
  );
}
