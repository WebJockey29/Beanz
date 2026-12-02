import { Outlet, Route, Routes, useLocation } from 'react-router';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { TabBar } from './components/TabBar';
import { DataProvider, useAccess } from './data/store';
import { SyncProvider } from './lib/sync';
import { ToastProvider } from './lib/toast';
import { ScanQueueRunner } from './lib/scan-queue-runner';

/*
 * Route-level code-splitting. Each screen (and what only it needs: @beanz/model, zod schemas,
 * Radix widgets) is its own chunk. All chunks are in the PWA precache, and they are prefetched
 * when the browser is idle so a first visit without the service worker still works offline.
 */
const screens = {
  brew: () => import('./screens/BrewScreen'),
  beans: () => import('./screens/BeansScreen'),
  scan: () => import('./screens/ScanScreen'),
  beanNew: () => import('./screens/BeanNewScreen'),
  beanEdit: () => import('./screens/BeanEditScreen'),
  machines: () => import('./screens/MachinesScreen'),
  machineEdit: () => import('./screens/MachineEditScreen'),
  history: () => import('./screens/HistoryScreen'),
  onboarding: () => import('./screens/OnboardingScreen'),
};
const BrewScreen = lazy(() => screens.brew().then((m) => ({ default: m.BrewScreen })));
const BeansScreen = lazy(() => screens.beans().then((m) => ({ default: m.BeansScreen })));
const ScanScreen = lazy(() => screens.scan().then((m) => ({ default: m.ScanScreen })));
const BeanNewScreen = lazy(() => screens.beanNew().then((m) => ({ default: m.BeanNewScreen })));
const BeanEditScreen = lazy(() => screens.beanEdit().then((m) => ({ default: m.BeanEditScreen })));
const MachinesScreen = lazy(() => screens.machines().then((m) => ({ default: m.MachinesScreen })));
const MachineEditScreen = lazy(() => screens.machineEdit().then((m) => ({ default: m.MachineEditScreen })));
const HistoryScreen = lazy(() => screens.history().then((m) => ({ default: m.HistoryScreen })));
const OnboardingScreen = lazy(() => screens.onboarding().then((m) => ({ default: m.OnboardingScreen })));
const AccessCodeSheet = lazy(() => import('./components/AccessCodeSheet').then((m) => ({ default: m.AccessCodeSheet })));

function usePrefetchScreens() {
  useEffect(() => {
    const run = () => Object.values(screens).forEach((load) => void load().catch(() => undefined));
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 4000 });
    else setTimeout(run, 1500);
  }, []);
}

/** While a screen's chunk loads (normally a few ms from the precache). No testid on purpose. */
const ScreenFallback = () => (
  <div className="skeleton" aria-busy="true" aria-label="Loading">
    <span className="skeleton__block skeleton__block--hero" />
    <span className="skeleton__block" style={{ width: '80%' }} />
  </div>
);

/** Tabbed shell: content scrolls, the tab bar stays in the thumb zone. */
function Shell() {
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  // On route change: back to the top, and move focus to the new screen for screen readers.
  useEffect(() => {
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <main id="main" ref={main} tabIndex={-1} className="shell__main">
        <Suspense fallback={<ScreenFallback />}>
          <Outlet />
        </Suspense>
      </main>
      <TabBar />
    </div>
  );
}

/** Mounted once the sheet is first needed (a 401, the badge, or Machines → This device). */
function AccessCodeHost() {
  const { sheetOpen } = useAccess();
  const opened = useRef(false);
  if (sheetOpen) opened.current = true;
  if (!opened.current) return null;
  return (
    <Suspense fallback={null}>
      <AccessCodeSheet />
    </Suspense>
  );
}

export function App() {
  usePrefetchScreens();
  return (
    <DataProvider>
      <SyncProvider>
        <ToastProvider>
          <Routes>
            <Route
              path="/welcome"
              element={
                <Suspense fallback={<ScreenFallback />}>
                  <OnboardingScreen />
                </Suspense>
              }
            />
            <Route element={<Shell />}>
              <Route index element={<BrewScreen />} />
              <Route path="beans" element={<BeansScreen />} />
              <Route path="beans/scan" element={<ScanScreen />} />
              <Route path="beans/new" element={<BeanNewScreen />} />
              <Route path="beans/:id" element={<BeanEditScreen />} />
              <Route path="machines" element={<MachinesScreen />} />
              <Route path="machines/new" element={<MachineEditScreen />} />
              <Route path="machines/:id" element={<MachineEditScreen />} />
              <Route path="history" element={<HistoryScreen />} />
              <Route path="*" element={<BrewScreen />} />
            </Route>
          </Routes>
          <AccessCodeHost />
          <ScanQueueRunner />
        </ToastProvider>
      </SyncProvider>
    </DataProvider>
  );
}
