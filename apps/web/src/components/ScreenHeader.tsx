import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Icon } from './Icon';
import { SyncBadge } from './SyncBadge';

type Props = { title: string; subtitle?: ReactNode; back?: string | true; action?: ReactNode; sync?: boolean };

/** Large left-aligned title (iOS large-title / Material top app bar pattern). */
export function ScreenHeader({ title, subtitle, back, action, sync = true }: Props) {
  const navigate = useNavigate();
  return (
    <header className="screen-header">
      <div className="screen-header__bar">
        {back ? (
          <button
            type="button"
            className="icon-button"
            data-testid="header-back"
            aria-label="Back"
            onClick={() => (back === true ? navigate(-1) : navigate(back))}
          >
            <Icon name="back" />
          </button>
        ) : (
          <span />
        )}
        <div className="screen-header__end">
          {sync && <SyncBadge />}
          {action}
        </div>
      </div>
      <h1 className="screen-header__title">{title}</h1>
      {subtitle && <p className="screen-header__subtitle">{subtitle}</p>}
    </header>
  );
}
