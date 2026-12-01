import { Link, useNavigate } from 'react-router';
import { RecommendationCard } from '../components/RecommendationCard';
import { ScreenHeader } from '../components/ScreenHeader';
import { ShotLogForm } from '../components/ShotLogForm';
import { EmptyState, ErrorState, Skeleton } from '../components/States';
import { Icon } from '../components/Icon';
import { useViewState } from '../lib/demo';
import { ROAST_LABEL, roastAge } from '../lib/format';
import { useSync } from '../lib/sync';
import { useToast } from '../lib/toast';
import { activeMachineId, bags, currentBagId, findBean, findMachine, prediction } from '../mock/data';

export function BrewScreen() {
  const view = useViewState();
  const toast = useToast();
  const navigate = useNavigate();
  const { online } = useSync();
  const machine = findMachine(activeMachineId)!;
  const bag = bags.find((b) => b.id === currentBagId)!;
  const bean = findBean(bag.beanId)!;

  return (
    <>
      <ScreenHeader title="Brew" />
      {view === 'loading' && <Skeleton hero lines={4} />}
      {view === 'error' && (
        <ErrorState
          title="Couldn't work out a grind"
          body="The recommendation failed to load. Your shots are safe on this phone."
          onRetry={() => navigate('/')}
        />
      )}
      {view === 'empty' && (
        <EmptyState icon="machines" title="Set up your grinder first" body="Beanz needs your machine's grind scale to suggest a setting. It takes about a minute.">
          <Link to="/welcome" className="button button--primary" data-testid="brew-start-setup">
            Set up my machine
          </Link>
        </EmptyState>
      )}
      {view === 'ready' && (
        <>
          <Link to="/beans" className="context-bar" data-testid="brew-change-bean">
            <span className="context-bar__text">
              <span className="context-bar__title">{bean.name}</span>
              <span className="context-bar__sub">
                {[bean.roastLevel ? `${ROAST_LABEL[bean.roastLevel]} roast` : null, roastAge(bean.roastDate, new Date('2026-12-01'))].filter(Boolean).join(', ')}
              </span>
            </span>
            <span className="context-bar__action">
              Change
              <Icon name="chevron" size={18} />
            </span>
          </Link>
          <RecommendationCard machine={machine} prediction={prediction} />
          <ShotLogForm
            machine={machine}
            bagId={bag.id}
            recommended={prediction.setting}
            expectedTime={prediction.expectedTime}
            onSave={(shot) =>
              toast.show({
                message: online ? `Shot saved at grind ${shot.grindSetting}` : 'Shot saved on this phone. It syncs when you are back online.',
                actionLabel: 'Undo',
                onAction: () => toast.show({ message: 'Shot removed' }),
              })
            }
          />
        </>
      )}
    </>
  );
}
