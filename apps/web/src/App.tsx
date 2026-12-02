import { Outlet, Route, Routes, useLocation } from 'react-router';
import { useEffect, useRef } from 'react';
import { TabBar } from './components/TabBar';
import { DataProvider } from './data/store';
import { SyncProvider } from './lib/sync';
import { ToastProvider } from './lib/toast';
import { BeanNewScreen } from './screens/BeanNewScreen';
import { BeansScreen } from './screens/BeansScreen';
import { BrewScreen } from './screens/BrewScreen';
import { HistoryScreen } from './screens/HistoryScreen';
import { MachineEditScreen } from './screens/MachineEditScreen';
import { MachinesScreen } from './screens/MachinesScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { ScanScreen } from './screens/ScanScreen';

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
        <Outlet />
      </main>
      <TabBar />
    </div>
  );
}

export function App() {
  return (
    <DataProvider>
    <SyncProvider>
      <ToastProvider>
        <Routes>
          <Route path="/welcome" element={<OnboardingScreen />} />
          <Route element={<Shell />}>
            <Route index element={<BrewScreen />} />
            <Route path="beans" element={<BeansScreen />} />
            <Route path="beans/scan" element={<ScanScreen />} />
            <Route path="beans/new" element={<BeanNewScreen />} />
            <Route path="machines" element={<MachinesScreen />} />
            <Route path="machines/new" element={<MachineEditScreen />} />
            <Route path="machines/:id" element={<MachineEditScreen />} />
            <Route path="history" element={<HistoryScreen />} />
            <Route path="*" element={<BrewScreen />} />
          </Route>
        </Routes>
      </ToastProvider>
    </SyncProvider>
    </DataProvider>
  );
}
