import { useMemo } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import type { Bag } from '@beanz/shared';
import { RecommendationCard } from '../components/RecommendationCard';
import { ScreenHeader } from '../components/ScreenHeader';
import { ShotLogForm } from '../components/ShotLogForm';
import { EmptyState, ErrorState, Notice, Skeleton } from '../components/States';
import { Icon } from '../components/Icon';
import { recommend } from '../data/brew';
import { useActions, useBrewContext } from '../data/store';
import { useViewState } from '../lib/demo';
import { formatSetting, ROAST_LABEL, roastAge } from '../lib/format';
import { useSync } from '../lib/sync';
import { useToast } from '../lib/toast';

export function BrewScreen() {
  const forced = useViewState();
  const toast = useToast();
  const navigate = useNavigate();
  const { online } = useSync();
  const actions = useActions();
  const { data, machine, bag, bean } = useBrewContext();

  // Recomputed from the local store on every change, so a logged shot updates it at once (offline too).
  const prediction = useMemo(() => (machine ? recommend(machine, data, bag, bean) : null), [machine, data, bag, bean]);
  const shotCount = bag ? data.shots.filter((s) => s.bagId === bag.id).length : 0;

  // An empty store isn't "no machine" until the first sync has had its say: on a second device
  // the machine arrives with the first pull, and onboarding it again would duplicate it.
  const waitingForSync = data.ready && !data.error && !machine && !data.firstSyncSettled;
  const view = forced !== 'ready' ? forced : !data.ready || waitingForSync ? 'loading' : data.error ? 'error' : !machine ? 'empty' : 'ready';

  if (forced === 'ready' && data.ready && !data.error && !machine && data.firstSyncSettled && !data.meta.onboardingSkipped) {
    return <Navigate to="/welcome" replace />;
  }

  return (
    <>
      <ScreenHeader title="Brew" />
      {data.meta.flagged.length > 0 && (
        <Notice tone="danger" icon="alert" testid="sync-flagged">
          <p>
            {data.meta.flagged.length} change{data.meta.flagged.length === 1 ? '' : 's'} couldn't be saved to your account: {data.meta.flagged[0]!.message}
          </p>
          <button type="button" className="link-button" data-testid="sync-flagged-dismiss" onClick={() => void actions.dismissFlagged()}>
            Dismiss
          </button>
        </Notice>
      )}
      {view === 'loading' && (
        <>
          {waitingForSync && (
            <p className="brew__checking" role="status" data-testid="brew-checking-account">
              Checking your account for a grinder…
            </p>
          )}
          <Skeleton hero lines={4} />
        </>
      )}
      {view === 'error' && (
        <ErrorState
          title="Couldn't work out a grind"
          body={data.error ? `This browser blocked local storage (${data.error}). Beanz needs it to keep your shots.` : 'The recommendation failed to load. Your shots are safe on this phone.'}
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
      {view === 'ready' && machine && prediction && (
        <>
          {bean ? (
            <Link to="/beans" className="context-bar" data-testid="brew-change-bean">
              <span className="context-bar__text">
                <span className="context-bar__title">{bean.name}</span>
                <span className="context-bar__sub">
                  {[bean.roastLevel ? `${ROAST_LABEL[bean.roastLevel]} roast` : null, roastAge(bean.roastDate), `${shotCount} shot${shotCount === 1 ? '' : 's'} on this bag`]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </span>
              <span className="context-bar__action">
                Change
                <Icon name="chevron" size={18} />
              </span>
            </Link>
          ) : (
            <Link to="/beans" className="context-bar" data-testid="brew-add-beans">
              <span className="context-bar__text">
                <span className="context-bar__title">Which beans?</span>
                <span className="context-bar__sub">Add the bag for a sharper first guess</span>
              </span>
              <span className="context-bar__action">
                Add
                <Icon name="chevron" size={18} />
              </span>
            </Link>
          )}
          <RecommendationCard machine={machine} prediction={prediction} />
          <ShotLogForm
            key={`${bag?.id ?? 'none'}:${shotCount}:${prediction.setting}`}
            machine={machine}
            bagId={bag?.id ?? ''}
            recommended={prediction.setting}
            expectedTime={prediction.expectedTime}
            onSave={async (fields) => {
              let target: Bag | null = bag;
              if (!target) target = (await actions.addBean({ name: 'Unlabelled beans', source: 'manual' })).bag;
              const shot = await actions.logShot({
                ...fields,
                bagId: target.id,
                machineId: machine.id,
                secondarySetting: machine.secondaryAdjustment?.value ?? null,
              });
              toast.show({
                message: online ? `Shot saved at grind ${formatSetting(shot.grindSetting, machine.step)}` : 'Shot saved on this phone. It syncs when you are back online.',
                actionLabel: 'Undo',
                onAction: () => {
                  void actions.removeShot(shot.id).then(() => toast.show({ message: 'Shot removed' }));
                },
              });
            }}
          />
        </>
      )}
    </>
  );
}
