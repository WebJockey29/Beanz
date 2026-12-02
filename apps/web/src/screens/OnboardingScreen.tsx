import * as RadioGroup from '@radix-ui/react-radio-group';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { MACHINE_PRESETS, machineFromPreset, type Machine } from '@beanz/shared';
import { Field } from '../components/Field';
import { GrindScale } from '../components/GrindScale';
import { Icon } from '../components/Icon';
import { recommend } from '../data/brew';
import { useActions, useData } from '../data/store';
import { confidenceWords, formatSetting, scaleSummary } from '../lib/format';
import { useToast } from '../lib/toast';

const STEPS = ['Grinder', 'Beans', 'Grind'] as const;

/**
 * First run: three short steps, value first, no account. Camera access is only asked for
 * when the person taps Scan (the file input), never up front.
 */
export function OnboardingScreen() {
  const navigate = useNavigate();
  const data = useData();
  const actions = useActions();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [preset, setPreset] = useState(MACHINE_PRESETS[0]!.id);
  const [customMin, setCustomMin] = useState('1');
  const [customMax, setCustomMax] = useState('30');
  const [customError, setCustomError] = useState<string | null>(null);
  const [created, setCreated] = useState<Machine | null>(null);
  const [createdFrom, setCreatedFrom] = useState('');
  const chosen = MACHINE_PRESETS.find((p) => p.id === preset);
  const machine = created ?? data.machines.find((m) => m.id === data.meta.activeMachineId) ?? null;
  // Step 3 shows the real model's first guess (no beans yet = medium-roast prior).
  const guess = useMemo(() => (machine ? recommend(machine, data, null, null) : null), [machine, data]);

  // A machine that syncs down while this screen is open (set up on another device) means this
  // person is not new: leave onboarding rather than have them add a duplicate. Machines that were
  // already here when the screen opened, or that this screen creates, don't count.
  const seenIds = useRef<Set<string> | null>(null);
  const creating = useRef(false);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const arrived = data.ready && seenIds.current ? data.machines.find((m) => !seenIds.current!.has(m.id)) : undefined;
  useEffect(() => {
    if (!data.ready) return;
    if (!seenIds.current) {
      seenIds.current = new Set(data.machines.map((m) => m.id));
      return;
    }
    if (creating.current || created || step > 0) {
      for (const m of data.machines) seenIds.current.add(m.id);
      return;
    }
    const synced = data.machines.find((m) => !seenIds.current!.has(m.id));
    if (synced) {
      for (const m of data.machines) seenIds.current.add(m.id); // act once
      toastRef.current.show({ message: `${synced.name} synced from your account` });
      navigate('/', { replace: true });
    }
  }, [data.ready, data.machines, created, step, navigate]);

  async function createMachine() {
    // A machine synced down from the account since this screen opened: never add a second one.
    if (!created && arrived) return navigate('/', { replace: true });
    // Back then Continue again with the same choice must not add a second machine.
    if (created && createdFrom === `${preset}:${customMin}:${customMax}`) return setStep(1);
    if (created) {
      await actions.removeMachine(created.id);
      setCreated(null);
    }
    setCreatedFrom(`${preset}:${customMin}:${customMax}`);
    if (preset === 'custom') {
      const min = Number(customMin.replace(',', '.'));
      const max = Number(customMax.replace(',', '.'));
      if (!Number.isFinite(min) || !Number.isFinite(max) || customMin.trim() === '' || customMax.trim() === '' || min >= max) {
        setCustomError('Coarsest must be higher than finest');
        return;
      }
      setCustomError(null);
      await add({ name: 'My grinder', scaleMin: min, scaleMax: max });
    } else if (chosen) {
      // The same preset already on this account (e.g. set up on another phone): use it.
      const fields = machineFromPreset(chosen);
      const same = data.machines.find((m) => m.name === fields.name && m.scaleMin === fields.scaleMin && m.scaleMax === fields.scaleMax && m.step === fields.step);
      if (same) await actions.activateMachine(same.id);
      else await add(fields);
    }
    setStep(1);
  }

  async function add(fields: Parameters<typeof actions.addMachine>[0]) {
    creating.current = true;
    try {
      const m = await actions.addMachine(fields, { activate: true });
      seenIds.current?.add(m.id);
      setCreated(m);
    } finally {
      creating.current = false;
    }
  }

  async function skip() {
    await actions.skipOnboarding();
    navigate('/');
  }

  return (
    <div className="onboarding">
      <div className="onboarding__top">
        {step > 0 ? (
          <button type="button" className="icon-button" aria-label="Back" data-testid="onboarding-back" onClick={() => setStep((s) => s - 1)}>
            <Icon name="back" />
          </button>
        ) : (
          <span />
        )}
        <ol className="steps" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <li key={s} className={i <= step ? 'is-done' : ''} aria-current={i === step ? 'step' : undefined}>
              <span className="visually-hidden">{s}</span>
            </li>
          ))}
        </ol>
        <button type="button" className="link-button" data-testid="onboarding-skip" onClick={() => void skip()}>
          Skip
        </button>
      </div>

      {step === 0 && (
        <section className="onboarding__body" aria-labelledby="ob-title">
          <h1 id="ob-title" className="onboarding__title">
            Which grinder do you use?
          </h1>
          <p className="onboarding__lead">Beanz suggests settings on your grinder's own numbers, so pick the one on your counter.</p>
          <RadioGroup.Root className="option-list" value={preset} onValueChange={setPreset} aria-labelledby="ob-title">
            {MACHINE_PRESETS.map((p) => (
              <RadioGroup.Item key={p.id} value={p.id} className="option" data-testid={`onboarding-preset-${p.id}`}>
                <span className="option__text">
                  <span className="option__title">{p.label}</span>
                  <span className="option__sub">
                    Dial {scaleSummary(p.machine)}
                    {p.machine.secondaryAdjustment ? `, ${p.machine.secondaryAdjustment.name.toLowerCase()} ${p.machine.secondaryAdjustment.min}–${p.machine.secondaryAdjustment.max}` : ''}
                  </span>
                </span>
                <span className="option__radio" aria-hidden="true" />
              </RadioGroup.Item>
            ))}
            <RadioGroup.Item value="custom" className="option" data-testid="onboarding-preset-custom">
              <span className="option__text">
                <span className="option__title">Something else</span>
                <span className="option__sub">Enter the numbers on your dial</span>
              </span>
              <span className="option__radio" aria-hidden="true" />
            </RadioGroup.Item>
          </RadioGroup.Root>
          {preset === 'custom' && (
            <div className="grid-2">
              <Field label="Finest" inputMode="decimal" value={customMin} onChange={(e) => setCustomMin(e.target.value)} data-testid="onboarding-custom-min" />
              <Field label="Coarsest" inputMode="decimal" value={customMax} onChange={(e) => setCustomMax(e.target.value)} error={customError} data-testid="onboarding-custom-max" />
            </div>
          )}
          <p className="field__hint">You can fine-tune dose, ratio and a second burr later in Machines.</p>
          <div className="action-bar">
            <button type="button" className="button button--primary button--block" data-testid="onboarding-next" onClick={() => void createMachine()}>
              Continue
            </button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="onboarding__body" aria-labelledby="ob-title">
          <h1 id="ob-title" className="onboarding__title">
            Now, your beans
          </h1>
          <p className="onboarding__lead">Photograph the front of the bag. Beanz reads the roast level, process and roast date, which set the first guess.</p>
          <div className="stack-2">
            <Link to="/beans/scan" className="button button--primary button--block button--lg" data-testid="onboarding-scan">
              <Icon name="camera" />
              Scan a bag
            </Link>
            <Link to="/beans/new" className="button button--secondary button--block" data-testid="onboarding-manual">
              Enter details by hand
            </Link>
            <button type="button" className="button button--quiet button--block" data-testid="onboarding-skip-beans" onClick={() => setStep(2)}>
              No bag handy, show a medium-roast guess
            </button>
          </div>
        </section>
      )}

      {step === 2 && machine && guess && (
        <section className="onboarding__body" aria-labelledby="ob-title">
          <h1 id="ob-title" className="onboarding__title" data-testid="onboarding-guess">
            Start at {formatSetting(guess.setting, machine.step)}
          </h1>
          <p className="onboarding__lead">
            {confidenceWords(guess.confidence)} for a medium roast on your {machine.name}. Pull a shot, log it, and the next suggestion will be closer.
          </p>
          <GrindScale min={machine.scaleMin} max={machine.scaleMax} step={machine.step} value={guess.setting} range={guess.range} />
          <div className="action-bar">
            <button type="button" className="button button--primary button--block" data-testid="onboarding-finish" onClick={() => navigate('/')}>
              Start brewing
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
