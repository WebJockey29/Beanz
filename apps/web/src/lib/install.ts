import { useEffect, useState } from 'react';

/**
 * "Install app" hint (PWA). Chromium (Android, desktop) fires `beforeinstallprompt` once the app
 * is installable; we keep that event and offer our own button. iOS Safari has no such event, so
 * it gets "Share → Add to Home Screen" instructions. Shown once: after the first app start that
 * shows it, it never comes back (and dismissing or installing hides it at once).
 */
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

export const INSTALL_HINT_KEY = 'beanz.installHint';
/** Within the session that first showed the hint it stays until dismissed. */
const SESSION_KEY = 'beanz.installHintSession';

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

export function initInstallCapture(win: Window = window) {
  win.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // no mini-infobar; our hint offers it at a calmer moment
    deferred = e as InstallPromptEvent;
    listeners.forEach((fn) => fn());
  });
  win.addEventListener('appinstalled', () => {
    deferred = null;
    markDone();
    listeners.forEach((fn) => fn());
  });
}

function read(store: 'local' | 'session', key: string): string | null {
  try {
    return (store === 'local' ? globalThis.localStorage : globalThis.sessionStorage)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(store: 'local' | 'session', key: string, value: string) {
  try {
    (store === 'local' ? globalThis.localStorage : globalThis.sessionStorage)?.setItem(key, value);
  } catch {
    // Storage blocked: the hint may show again next time; harmless.
  }
}
function markDone() {
  write('local', INSTALL_HINT_KEY, 'done');
}

export type InstallPlatform = 'prompt' | 'ios' | null;

/** iPhone / iPad Safari, not already on the Home Screen, and not an in-app browser (no Add to Home Screen there). */
export function isIosSafari(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> & { standalone?: boolean } = navigator): boolean {
  const ua = nav.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1);
  if (!ios || nav.standalone === true) return false;
  return /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|GSA|FBAN|FBAV|Instagram|Line\//.test(ua);
}

export function isStandalone(): boolean {
  try {
    return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/**
 * Whether to show the hint, given what was stored. `seen` = the session id that first showed it.
 * Pure, for tests.
 */
export function shouldShowInstallHint(o: { platform: InstallPlatform; stored: string | null; thisSession: string | null; standalone: boolean }): boolean {
  if (!o.platform || o.standalone || o.stored === 'done') return false;
  if (o.stored === null) return true; // never shown
  return o.stored === o.thisSession; // shown before: only within that same session
}

export function useInstallHint() {
  const [, bump] = useState(0);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, []);
  const platform: InstallPlatform = deferred ? 'prompt' : typeof navigator !== 'undefined' && isIosSafari(navigator as never) ? 'ios' : null;
  const stored = read('local', INSTALL_HINT_KEY);
  let session = read('session', SESSION_KEY);
  const visible = !hidden && shouldShowInstallHint({ platform, stored, thisSession: session, standalone: isStandalone() });
  useEffect(() => {
    if (!visible || stored !== null) return;
    // First time it is shown: remember this session, so a later app start doesn't show it again.
    session ??= String(Date.now());
    write('session', SESSION_KEY, session);
    write('local', INSTALL_HINT_KEY, session);
  }, [visible, stored]);
  return {
    visible,
    platform,
    dismiss() {
      markDone();
      setHidden(true);
    },
    async install() {
      const e = deferred;
      if (!e) return;
      deferred = null;
      await e.prompt();
      await e.userChoice.catch(() => undefined);
      markDone();
      setHidden(true);
    },
  };
}
