import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export function EmptyState({ icon, title, body, children, testid }: { icon: IconName; title: string; body: ReactNode; children?: ReactNode; testid?: string }) {
  return (
    <div className="state" data-testid={testid ?? 'empty-state'}>
      <span className="state__icon">
        <Icon name={icon} size={28} />
      </span>
      <h2 className="state__title">{title}</h2>
      <p className="state__body">{body}</p>
      {children && <div className="state__actions">{children}</div>}
    </div>
  );
}

export function ErrorState({ title, body, onRetry }: { title: string; body: ReactNode; onRetry?: () => void }) {
  return (
    <div className="state state--error" role="alert" data-testid="error-state">
      <span className="state__icon">
        <Icon name="alert" size={28} />
      </span>
      <h2 className="state__title">{title}</h2>
      <p className="state__body">{body}</p>
      {onRetry && (
        <div className="state__actions">
          <button type="button" className="button button--secondary" data-testid="retry" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

/** Content-shaped placeholder; announced once via aria-busy on the container. */
export function Skeleton({ lines = 3, hero = false }: { lines?: number; hero?: boolean }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading" data-testid="loading-state">
      {hero && <span className="skeleton__block skeleton__block--hero" />}
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton__block" style={{ width: `${92 - i * 14}%` }} />
      ))}
    </div>
  );
}

export function Notice({ tone = 'info', icon, children, testid }: { tone?: 'info' | 'warn' | 'danger'; icon?: IconName; children: ReactNode; testid?: string }) {
  return (
    <div className={`notice notice--${tone}`} data-testid={testid}>
      {icon && <Icon name={icon} size={20} />}
      <div>{children}</div>
    </div>
  );
}
