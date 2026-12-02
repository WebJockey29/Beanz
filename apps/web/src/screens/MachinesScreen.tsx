import { Link, useNavigate } from 'react-router';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { EmptyState, ErrorState, Skeleton } from '../components/States';
import { useViewState } from '../lib/demo';
import { scaleSummary } from '../lib/format';
import { useToast } from '../lib/toast';
import { RecordProblem } from '../components/RecordProblem';
import { outboxKey } from '../data/db';
import { useAccess, useActions, useBrewContext, useRecordProblems } from '../data/store';

export function MachinesScreen() {
  const forced = useViewState();
  const navigate = useNavigate();
  const toast = useToast();
  const actions = useActions();
  const { data, machine: activeMachine } = useBrewContext();
  const machines = data.machines;
  const problems = useRecordProblems();
  const active = activeMachine?.id ?? null;
  const view = forced !== 'ready' ? forced : !data.ready ? 'loading' : data.error ? 'error' : machines.length === 0 ? 'empty' : 'ready';

  return (
    <>
      <ScreenHeader
        title="Machines"
        action={
          <Link to="/machines/new" className="icon-button icon-button--filled" aria-label="Add machine" data-testid="machines-add">
            <Icon name="plus" />
          </Link>
        }
      />
      {view === 'loading' && <Skeleton lines={4} />}
      {view === 'error' && <ErrorState title="Couldn't load your machines" body="Check your connection and try again." onRetry={() => navigate('/machines')} />}
      {view === 'empty' && (
        <EmptyState icon="machines" title="No machines yet" body="Add your grinder or espresso machine. Pick a common model, or enter your own grind scale.">
          <Link to="/machines/new" className="button button--primary" data-testid="machines-empty-add">
            Add a machine
          </Link>
        </EmptyState>
      )}
      {view === 'ready' && (
        <ul className="machine-list" data-testid="machines-list">
          {machines.map((m) => {
            const isActive = m.id === active;
            return (
              <li key={m.id} className={`machine-item${isActive ? ' is-active' : ''}`} data-testid={`machine-row-${m.id}`}>
                <Link to={`/machines/${m.id}`} className="machine-item__main" data-testid={`machine-edit-${m.id}`}>
                  <span className="list__title">
                    {m.name}
                    {isActive && <span className="badge badge--accent">In use</span>}
                  </span>
                  <span className="list__sub">Grind {scaleSummary(m)}</span>
                  {m.secondaryAdjustment && (
                    <span className="list__sub">
                      {m.secondaryAdjustment.name} {m.secondaryAdjustment.min}–{m.secondaryAdjustment.max}, set to {m.secondaryAdjustment.value}
                    </span>
                  )}
                  <span className="list__sub">
                    {m.defaultDose} g in, {Math.round(m.defaultDose * m.defaultRatio)} g out, {m.targetTimeMin}–{m.targetTimeMax} s
                  </span>
                </Link>
                {!isActive && (
                  <button
                    type="button"
                    className="button button--secondary button--sm"
                    data-testid={`machine-activate-${m.id}`}
                    onClick={() => {
                      void actions.activateMachine(m.id).then(() => toast.show({ message: `Now brewing on ${m.name}` }));
                    }}
                  >
                    Use this machine
                  </button>
                )}
                {problems.get(outboxKey('machines', m.id)) && <RecordProblem problem={problems.get(outboxKey('machines', m.id))!} />}
              </li>
            );
          })}
        </ul>
      )}
      <DeviceSettings />
    </>
  );
}

/** This device: the access code that lets it sync (CONTRACTS §5). */
function DeviceSettings() {
  const access = useAccess();
  const actions = useActions();
  const toast = useToast();
  const status = access.required
    ? { title: access.hasCode ? 'Code not accepted' : 'Code needed', sub: 'Syncing is paused. Your changes stay on this phone.' }
    : access.hasCode
      ? { title: 'Saved on this phone', sub: 'This phone syncs with your Beanz server.' }
      : { title: 'No code saved', sub: 'Not needed on a local test server. Beanz asks if your server wants one.' };
  return (
    <section className="group device-settings" aria-labelledby="device-settings-title" data-testid="settings-access">
      <h2 id="device-settings-title" className="group__title">
        This device
      </h2>
      <div className="device-settings__row">
        <div className="list__main">
          <span className="list__title">Access code</span>
          <span className="list__sub" data-testid="settings-access-status" data-state={access.required ? 'required' : access.hasCode ? 'saved' : 'none'}>
            {status.title}. {status.sub}
          </span>
        </div>
      </div>
      <div className="device-settings__actions">
        <button type="button" className="button button--secondary button--sm" onClick={actions.openAccessSheet} data-testid="settings-access-change">
          {access.hasCode ? 'Change code' : 'Enter code'}
        </button>
        {access.hasCode && (
          <ConfirmDialog
            testid="settings-access-forget-dialog"
            title="Forget the access code?"
            body="This phone stops syncing until you enter the code again. Nothing on the phone is deleted."
            confirmLabel="Forget code"
            onConfirm={() => {
              actions.forgetAccessCode();
              toast.show({ message: 'Access code forgotten' });
            }}
            trigger={
              <button type="button" className="button button--danger-quiet button--sm" data-testid="settings-access-forget">
                Forget code
              </button>
            }
          />
        )}
      </div>
    </section>
  );
}
