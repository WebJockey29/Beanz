import { Link, useNavigate } from 'react-router';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { EmptyState, ErrorState, Skeleton } from '../components/States';
import { useViewState } from '../lib/demo';
import { ROAST_LABEL, roastAge } from '../lib/format';
import { RecordProblem } from '../components/RecordProblem';
import { outboxKey } from '../data/db';
import { useActions, useBrewContext, useRecordProblems } from '../data/store';
import { useToast } from '../lib/toast';

export function BeansScreen() {
  const forced = useViewState();
  const navigate = useNavigate();
  const toast = useToast();
  const actions = useActions();
  const { data, machine, bean: current } = useBrewContext();
  const { beans, bags, shots } = data;
  const problems = useRecordProblems();
  const currentBeanId = current?.id;
  const view = forced !== 'ready' ? forced : !data.ready ? 'loading' : data.error ? 'error' : beans.length === 0 ? 'empty' : 'ready';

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
              // A refused change to the bean itself, or to one of its bags (bags have no row of their own).
              const problem = problems.get(outboxKey('beans', b.id)) ?? bagIds.map((id) => problems.get(outboxKey('bags', id))).find(Boolean);
              return (
                <li key={b.id} className="bean-item">
                  <Link
                    to="/"
                    className="list__row"
                    data-testid={`bean-row-${b.id}`}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={(e) => {
                      if (!machine || isCurrent) return;
                      e.preventDefault();
                      void actions.brewBean(b.id).then(() => {
                        toast.show({ message: `Brewing ${b.name} on the ${machine.name}` });
                        navigate('/');
                      });
                    }}
                  >
                    <span className="list__main">
                      <span className="list__title">
                        {b.name}
                        {isCurrent && <span className="badge">Brewing</span>}
                      </span>
                      <span className="list__sub">{[b.roaster, b.origin].filter(Boolean).join(', ')}</span>
                      <span className="list__sub">
                        {[b.roastLevel ? `${ROAST_LABEL[b.roastLevel]} roast` : null, roastAge(b.roastDate), `${count} shot${count === 1 ? '' : 's'}`]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </span>
                  </Link>
                  <Link to={`/beans/${b.id}`} className="icon-button bean-item__edit" aria-label={`Edit ${b.name}`} data-testid={`bean-edit-${b.id}`}>
                    <Icon name="pencil" size={20} />
                  </Link>
                  {problem && <RecordProblem problem={problem} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
