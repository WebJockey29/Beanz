import { Link, useNavigate } from 'react-router';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { EmptyState, ErrorState, Skeleton } from '../components/States';
import { useViewState } from '../lib/demo';
import { ROAST_LABEL, roastAge } from '../lib/format';
import { bags, beans, currentBagId, shots } from '../mock/data';

export function BeansScreen() {
  const view = useViewState();
  const navigate = useNavigate();
  const currentBeanId = bags.find((b) => b.id === currentBagId)?.beanId;

  return (
    <>
      <ScreenHeader title="Beans" />
      <div className="scan-cta">
        <Link to="/beans/scan" className="button button--primary button--block button--lg" data-testid="beans-scan">
          <Icon name="camera" />
          Scan a bag
        </Link>
        <Link to="/beans/new" className="button button--quiet button--block" data-testid="beans-manual">
          Enter details by hand
        </Link>
      </div>

      {view === 'loading' && <Skeleton lines={5} />}
      {view === 'error' && <ErrorState title="Couldn't load your beans" body="Check your connection and try again." onRetry={() => navigate('/beans')} />}
      {view === 'empty' && (
        <EmptyState icon="beans" title="No beans yet" body="Scan the front of a bag and Beanz reads the roaster, origin, process and roast date for you." />
      )}
      {view === 'ready' && (
        <section aria-labelledby="beans-list-title">
          <h2 id="beans-list-title" className="section-title">
            Your beans
          </h2>
          <ul className="list" data-testid="beans-list">
            {beans.map((b) => {
              const bagIds = bags.filter((g) => g.beanId === b.id).map((g) => g.id);
              const count = shots.filter((s) => bagIds.includes(s.bagId)).length;
              const isCurrent = b.id === currentBeanId;
              return (
                <li key={b.id}>
                  <Link to="/" className="list__row" data-testid={`bean-row-${b.id}`} aria-current={isCurrent ? 'true' : undefined}>
                    <span className="list__main">
                      <span className="list__title">
                        {b.name}
                        {isCurrent && <span className="badge">Brewing</span>}
                      </span>
                      <span className="list__sub">{[b.roaster, b.origin].filter(Boolean).join(', ')}</span>
                      <span className="list__sub">
                        {[b.roastLevel ? `${ROAST_LABEL[b.roastLevel]} roast` : null, roastAge(b.roastDate, new Date('2026-12-01')), `${count} shot${count === 1 ? '' : 's'}`]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </span>
                    <Icon name="chevron" size={20} className="list__chevron" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
