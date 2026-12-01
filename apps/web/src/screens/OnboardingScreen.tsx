import * as RadioGroup from '@radix-ui/react-radio-group';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Field } from '../components/Field';
import { GrindScale } from '../components/GrindScale';
import { Icon } from '../components/Icon';
import { formatSetting, scaleSummary } from '../lib/format';
import { MACHINE_PRESETS } from '../mock/data';

const STEPS = ['Grinder', 'Beans', 'Grind'] as const;

/**
 * First run: three short steps, value first, no account. Camera access is only asked for
 * when the person taps Scan (the file input), never up front.
 */
export function OnboardingScreen() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [preset, setPreset] = useState(MACHINE_PRESETS[0]!.key);
  const [customMin, setCustomMin] = useState('1');
  const [customMax, setCustomMax] = useState('30');
  const chosen = MACHINE_PRESETS.find((p) => p.key === preset);
  const scale = chosen
    ? { min: chosen.fields.scaleMin, max: chosen.fields.scaleMax, step: chosen.fields.step ?? 1 }
    : { min: Number(customMin) || 0, max: Number(customMax) || 30, step: 1 };
  const start = Math.round(scale.min + (scale.max - scale.min) * 0.3);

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
        <Link to="/" className="link-button" data-testid="onboarding-skip">
          Skip
        </Link>
      </div>

      {step === 0 && (
        <section className="onboarding__body" aria-labelledby="ob-title">
          <h1 id="ob-title" className="onboarding__title">
            Which grinder do you use?
          </h1>
          <p className="onboarding__lead">Beanz suggests settings on your grinder's own numbers, so pick the one on your counter.</p>
          <RadioGroup.Root className="option-list" value={preset} onValueChange={setPreset} aria-labelledby="ob-title">
            {MACHINE_PRESETS.map((p) => (
              <RadioGroup.Item key={p.key} value={p.key} className="option" data-testid={`onboarding-preset-${p.key}`}>
                <span className="option__text">
                  <span className="option__title">{p.label}</span>
                  <span className="option__sub">
                    {scaleSummary({ scaleMin: p.fields.scaleMin, scaleMax: p.fields.scaleMax, step: p.fields.step ?? 1, stepped: p.fields.stepped ?? true })}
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
              <Field label="Coarsest" inputMode="decimal" value={customMax} onChange={(e) => setCustomMax(e.target.value)} data-testid="onboarding-custom-max" />
            </div>
          )}
          <p className="field__hint">You can fine-tune dose, ratio and a second burr later in Machines.</p>
          <div className="action-bar">
            <button type="button" className="button button--primary button--block" data-testid="onboarding-next" onClick={() => setStep(1)}>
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

      {step === 2 && (
        <section className="onboarding__body" aria-labelledby="ob-title">
          <h1 id="ob-title" className="onboarding__title">
            Start at {formatSetting(start, scale.step)}
          </h1>
          <p className="onboarding__lead">A first guess for a medium roast on your {chosen?.fields.name ?? 'grinder'}. Pull a shot, log it, and the next suggestion will be closer.</p>
          <GrindScale min={scale.min} max={scale.max} step={scale.step} value={start} range={[Math.max(scale.min, start - 2), Math.min(scale.max, start + 2)]} />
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
