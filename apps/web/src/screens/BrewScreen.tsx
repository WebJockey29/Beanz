import { useMemo } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import type { Bag } from '@beanz/shared';
import { RecommendationCard } from '../components/RecommendationCard';
import { ScreenHeader } from '../components/ScreenHeader';
import { ShotLogForm } from '../components/ShotLogForm';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { InstallHint } from '../components/InstallHint';
import { EmptyState, ErrorState, Skeleton } from '../components/States';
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
  const { data, machine, bag, bean, finishedBag, finishedBean } = useBrewContext();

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
      {view === 'ready' && machine && finishedBag && (
        <section className="next-bag" aria-labelledby="next-bag-title" data-testid="brew-next-bag">
          <span className="next-bag__icon" aria-hidden="true">
            <Icon name="check" size={24} />
          </span>
          <h2 id="next-bag-title" className="next-bag__title">
            {finishedBean ? `${finishedBean.name} is finished` : 'Bag finished'}
          </h2>
          <p className="next-bag__body">
            Its shots stay in History and keep teaching Beanz about your {machine.name}. Which beans are next?
          </p>
          <div className="next-bag__actions">
            <Link to="/beans/scan" className="button button--primary button--block button--lg" data-testid="brew-next-scan">
              <Icon name="camera" />
              Scan the next bag
            </Link>
            <Link to="/beans" className="button button--secondary button--block" data-testid="brew-next-pick">
              Pick from my beans
            </Link>
            {finishedBean && (
              <button
                type="button"
                className="button button--quiet button--block"
                data-testid="brew-next-same"
                onClick={() => void actions.brewBean(finishedBean.id).then(() => toast.show({ message: `New bag of ${finishedBean.name} opened` }))}
              >
                Another bag of the same
              </button>
            )}
          </div>
        </section>
      )}
      {view === 'ready' && machine && prediction && !finishedBag && (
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
          {bag && bean && (
            <div className="finish-bag">
              <ConfirmDialog
                testid="brew-finish-dialog"
                tone="primary"
                title={`Finished ${bean.name}?`}
                body="Beanz marks this bag as finished and asks which beans are next. Its shots stay in History and keep teaching the model."
                confirmLabel="Mark bag finished"
                onConfirm={() => {
                  const id = bag.id;
                  void actions.finishBag(id).then(() =>
                    toast.show({
                      message: `${bean.name} marked finished`,
                      actionLabel: 'Undo',
                      onAction: () => void actions.reopenBag(id),
                    }),
                  );
                }}
                trigger={
                  <button type="button" className="link-button" data-testid="brew-finish-bag">
                    Bag empty? Mark it finished
                  </button>
                }
              />
            </div>
          )}
        </>
      )}
      {view === 'ready' && machine && <InstallHint />}
    </>
  );
}
