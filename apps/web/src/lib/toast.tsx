import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Toast = { id: number; message: string; actionLabel?: string; onAction?: () => void };
type ToastApi = { show: (t: Omit<Toast, 'id'>) => void };

const ToastContext = createContext<ToastApi>({ show: () => {} });

/** One toast at a time, bottom of the screen above the tab bar, announced politely. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const nextId = useRef(0);

  const show = useCallback((t: Omit<Toast, 'id'>) => {
    setToast({ ...t, id: ++nextId.current });
  }, []);

  /** Dismiss only this toast, so a toast shown by its own action isn't wiped in the same update. */
  const dismiss = useCallback((id: number) => {
    setToast((current) => (current?.id === id ? null : current));
  }, []);

  useEffect(() => {
    if (!toast) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer.current);
  }, [toast]);

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div className="toast" key={toast.id} data-testid="toast">
            <span>{toast.message}</span>
            {toast.actionLabel && (
              <button
                type="button"
                className="toast__action"
                data-testid="toast-action"
                onClick={() => {
                  dismiss(toast.id);
                  toast.onAction?.();
                }}
              >
                {toast.actionLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
