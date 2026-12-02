import { useRegisterSW } from 'virtual:pwa-register/react';

/** "New version ready" banner (prompt-to-reload), so an update never interrupts a shot log. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh && !offlineReady) return null;
  return (
    <div className="update-banner" role="status" data-testid="pwa-update">
      <span>{needRefresh ? 'A new version of Beanz is ready.' : 'Beanz now works offline.'}</span>
      {needRefresh ? (
        <button type="button" className="toast__action" data-testid="pwa-reload" onClick={() => updateServiceWorker(true)}>
          Reload
        </button>
      ) : (
        <button type="button" className="toast__action" data-testid="pwa-dismiss" onClick={() => { setOfflineReady(false); setNeedRefresh(false); }}>
          OK
        </button>
      )}
    </div>
  );
}
