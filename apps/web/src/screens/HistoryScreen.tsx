import { useState } from 'react';
import { normalisedShotTime } from '@beanz/model';
import { useNavigate, Link } from 'react-router';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { Segmented } from '../components/Segmented';
import { EmptyState, ErrorState, Skeleton } from '../components/States';
import { TrendChart } from '../components/TrendChart';
import { useViewState } from '../lib/demo';
import { formatDay, formatSetting, TAG_LABEL } from '../lib/format';
import { RecordProblem } from '../components/RecordProblem';
import { outboxKey } from '../data/db';
import { useActions, useBrewContext, useRecordProblems } from '../data/store';
import { useToast } from '../lib/toast';

export function HistoryScreen() {
  const forced = useViewState();
  const navigate = useNavigate();
  const { data, machine: active } = useBrewContext();
  const actions = useActions();
  const toast = useToast();
  const { machines, bags, shots } = data;
  const problems = useRecordProblems();
  const [picked, setMachineId] = useState<string | null>(null);
  const machineId = picked && machines.some((m) => m.id === picked) ? picked : (active?.id ?? '');
  const machine = machines.find((m) => m.id === machineId);
  const findBean = (id: string) => data.beans.find((b) => b.id === id);
  const machineShots = shots.filter((s) => s.machineId === machineId);
  // Prediction error = |actual − predicted| in the model's units (time normalised to the target yield).
  const points = machineShots.flatMap((s) => {
    const t = machine ? normalisedShotTime(s, machine.defaultRatio) : null;
    return t != null && s.predictedTime != null ? [{ at: s.pulledAt, error: Math.abs(t - s.predictedTime) }] : [];
  });
  const first = points[0];
  // Recent accuracy excludes the very first (uninformed) shot once there is more than one.
  const recent = (points.length > 1 ? points.slice(1) : points).slice(-3);
  const recentAvg = recent.reduce((a, p) => a + p.error, 0) / Math.max(1, recent.length);
  const view = forced !== 'ready' ? forced : !data.ready ? 'loading' : data.error ? 'error' : 'ready';
  const empty = view === 'empty' || machineShots.length === 0;
  const machineName = machine?.name ?? 'your machine';

  return (
    <>
      <ScreenHeader title="History" />
      {machines.length > 1 && (
        <div className="form-block">
          <span id="history-machine" className="visually-hidden">
            Machine
          </span>
          <Segmented
            value={machineId}
            onChange={setMachineId}
            labelledBy="history-machine"
            testid="history-machine"
            options={machines.map((m) => ({ value: m.id, label: m.name }))}
          />
        </div>
      )}

      {view === 'loading' && <Skeleton hero lines={4} />}
      {view === 'error' && <ErrorState title="Couldn't load your history" body="Your shots are safe on this phone. Try again in a moment." onRetry={() => navigate('/history')} />}
      {view !== 'loading' && view !== 'error' && empty && (
        <EmptyState icon="history" title={machine ? `No shots on the ${machine.name} yet` : 'No shots yet'} body="Log a shot on Brew. After two or three, you'll see predictions tighten here.">
          <Link to="/" className="button button--primary" data-testid="history-go-brew">
            Go to Brew
          </Link>
        </EmptyState>
      )}
      {view === 'ready' && !empty && machine && (
        <>
          <section className="learning" aria-labelledby="learning-title" data-testid="learning-summary">
            <h2 id="learning-title" className="learning__headline">
              Predictions are within ±{recentAvg.toFixed(1)} s now
            </h2>
            {first && (
              <p className="learning__sub">
                Down from ±{first.error.toFixed(1)} s on your first shot. Each shot you log teaches Beanz how your {machineName} responds.
              </p>
            )}
            <TrendChart points={points} />
          </section>

          {bags
            .filter((b) => b.machineId === machineId && machineShots.some((s) => s.bagId === b.id))
            .reverse()
            .map((bag) => {
              const bean = findBean(bag.beanId);
              const list = machineShots.filter((s) => s.bagId === bag.id).reverse();
              return (
                <section key={bag.id} className="bag-history" aria-labelledby={`bag-${bag.id}`} data-testid={`history-bag-${bag.id}`}>
                  <h2 id={`bag-${bag.id}`} className="section-title">
                    {bean?.name ?? 'Unknown beans'}
                    <span className="section-title__meta">
                      {list.length} shot{list.length === 1 ? '' : 's'}
                      {bag.finishedAt ? ', finished' : ''}
                    </span>
                  </h2>
                  {problems.get(outboxKey('bags', bag.id)) && <RecordProblem problem={problems.get(outboxKey('bags', bag.id))!} />}
                  <ol className="shot-list">
                    {list.map((s) => (
                      <li key={s.id} className="shot-row" data-testid={`shot-row-${s.id}`}>
                        <span className="shot-row__grind" aria-label={`Grind ${formatSetting(s.grindSetting, machine.step)}`}>
                          {formatSetting(s.grindSetting, machine.step)}
                        </span>
                        <span className="shot-row__main">
                          <span className="shot-row__line">
                            {s.timeS ?? '–'} s, {s.yieldG ?? '–'} g
                            {s.rating != null && <span className="shot-row__rating"> rated {s.rating}/5</span>}
                          </span>
                          <span className="shot-row__tags">
                            {formatDay(s.pulledAt)}
                            {s.feedbackTags.map((t) => (
                              <span key={t} className={`tag${t === 'great' ? ' tag--good' : ''}`}>
                                {TAG_LABEL[t]}
                              </span>
                            ))}
                          </span>
                        </span>
                        <ConfirmDialog
                          testid="shot-delete-dialog"
                          title="Delete this shot?"
                          body={`${formatSetting(s.grindSetting, machine.step)} on ${formatDay(s.pulledAt)}. Beanz stops learning from it and updates your next recommendation. You can't undo this.`}
                          confirmLabel="Delete shot"
                          onConfirm={() => void actions.removeShot(s.id).then(() => toast.show({ message: 'Shot deleted' }))}
                          trigger={
                            <button
                              type="button"
                              className="icon-button shot-row__delete"
                              data-testid={`shot-delete-${s.id}`}
                              aria-label={`Delete shot at grind ${formatSetting(s.grindSetting, machine.step)}, ${formatDay(s.pulledAt)}`}
                            >
                              <Icon name="trash" size={20} />
                            </button>
                          }
                        />
                        {problems.get(outboxKey('shots', s.id)) && <RecordProblem problem={problems.get(outboxKey('shots', s.id))!} compact />}
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })}
        </>
      )}
    </>
  );
}
