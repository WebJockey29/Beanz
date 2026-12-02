import { useSearchParams } from 'react-router';

/**
 * Phase 0 only: `?state=loading|empty|error` renders a screen's non-happy states with mock
 * data, so design review and e2e can reach every state. Phase 1 replaces this with real
 * query status from the IndexedDB store.
 */
export type ViewState = 'ready' | 'loading' | 'empty' | 'error';

export function useViewState(): ViewState {
  const [params] = useSearchParams();
  const s = params.get('state');
  return s === 'loading' || s === 'empty' || s === 'error' ? s : 'ready';
}
