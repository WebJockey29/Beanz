import * as Switch from '@radix-ui/react-switch';
import { useState, type FormEvent, type ReactNode } from 'react';
import { MACHINE_DEFAULTS, MachineCreate, type MachineFields } from '@beanz/shared';
import { formatSetting } from '../lib/format';
import { Field } from './Field';
import { GrindScale } from './GrindScale';
import { Segmented } from './Segmented';

export type MachineDraft = Partial<MachineFields> & Pick<MachineFields, 'name' | 'scaleMin' | 'scaleMax'>;

type Props = { initial: MachineDraft; submitLabel: string; onSubmit: (m: MachineCreate) => void; footer?: ReactNode };

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));

/**
 * Machine settings as grouped sections (platform settings pattern): name, grind scale with a
 * live ruler preview, optional second adjustment, shot defaults. Validated with the shared
 * MachineCreate schema so the form and the API agree on the rules.
 */
export function MachineForm({ initial, submitLabel, onSubmit, footer }: Props) {
  const d = { ...MACHINE_DEFAULTS, ...initial };
  const [name, setName] = useState(d.name);
  const [brand, setBrand] = useState(d.brand ?? '');
  const [model, setModel] = useState(d.model ?? '');
  const [min, setMin] = useState(String(d.scaleMin));
  const [max, setMax] = useState(String(d.scaleMax));
  const [step, setStep] = useState(String(d.step));
  const [stepped, setStepped] = useState<'stepped' | 'stepless'>(d.stepped ? 'stepped' : 'stepless');
  const [hasSecondary, setHasSecondary] = useState(d.secondaryAdjustment != null);
  const sec = d.secondaryAdjustment ?? { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 };
  const [secName, setSecName] = useState(sec.name);
  const [secMin, setSecMin] = useState(String(sec.min));
  const [secMax, setSecMax] = useState(String(sec.max));
  const [secValue, setSecValue] = useState(String(sec.value));
  const [dose, setDose] = useState(String(d.defaultDose));
  const [ratio, setRatio] = useState(String(d.defaultRatio));
  const [tMin, setTMin] = useState(String(d.targetTimeMin));
  const [tMax, setTMax] = useState(String(d.targetTimeMax));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const nMin = num(min);
  const nMax = num(max);
  const nStep = num(step);
  const previewOk = Number.isFinite(nMin) && Number.isFinite(nMax) && nMin < nMax && nStep > 0;
  const yieldG = Math.round(num(dose) * num(ratio));

  function submit(e: FormEvent) {
    e.preventDefault();
    const candidate = {
      name,
      brand: brand.trim() || null,
      model: model.trim() || null,
      scaleMin: nMin,
      scaleMax: nMax,
      step: nStep,
      stepped: stepped === 'stepped',
      secondaryAdjustment: hasSecondary
        ? { name: secName, min: num(secMin), max: num(secMax), step: sec.step, value: num(secValue) }
        : null,
      defaultDose: num(dose),
      defaultRatio: num(ratio),
      targetTimeMin: num(tMin),
      targetTimeMax: num(tMax),
      // Carried through from a preset (the server merges offline duplicates by presetId).
      presetId: d.presetId ?? null,
    };
    const parsed = MachineCreate.safeParse(candidate);
    if (parsed.success) {
      setErrors({});
      onSubmit(parsed.data);
      return;
    }
    const next: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? (issue.message.includes('scale') ? 'scaleMax' : 'targetTimeMax'));
      next[key] ??= friendly(key, issue.message);
    }
    setErrors(next);
  }

  return (
    <form className="machine-form" onSubmit={submit} noValidate data-testid="machine-form">
      <fieldset className="group">
        <legend className="group__title">Machine</legend>
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} autoComplete="off" data-testid="machine-name" />
        <div className="grid-2">
          <Field label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} data-testid="machine-brand" />
          <Field label="Model" value={model} onChange={(e) => setModel(e.target.value)} data-testid="machine-model" />
        </div>
      </fieldset>

      <fieldset className="group">
        <legend className="group__title">Grind scale</legend>
        <p className="group__hint">Use the numbers printed on your grinder. The lowest number is the finest grind.</p>
        <div className="grid-3">
          <Field label="Finest" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} error={errors.scaleMin} data-testid="machine-scale-min" />
          <Field label="Coarsest" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} error={errors.scaleMax} data-testid="machine-scale-max" />
          <Field label="Step" inputMode="decimal" value={step} onChange={(e) => setStep(e.target.value)} error={errors.step} data-testid="machine-step" />
        </div>
        <div className="form-block">
          <p id="adjust-label" className="field__label">
            Adjustment
          </p>
          <Segmented
            value={stepped}
            onChange={setStepped}
            labelledBy="adjust-label"
            testid="machine-adjust"
            options={[
              { value: 'stepped', label: 'Clicks (stepped)' },
              { value: 'stepless', label: 'Stepless' },
            ]}
          />
          <p className="field__hint">
            {stepped === 'stepped' ? 'Each click moves one step.' : 'Turns freely; Beanz suggests settings to the nearest step mark.'}
          </p>
        </div>
        <div className="scale-preview" aria-live="polite">
          {previewOk ? (
            <GrindScale min={nMin} max={nMax} step={nStep} compact label={`Preview: ${formatSetting(nMin, nStep)} to ${formatSetting(nMax, nStep)}`} />
          ) : (
            <p className="field__hint">Enter a finest value lower than the coarsest to see the scale.</p>
          )}
        </div>
      </fieldset>

      <fieldset className="group">
        <legend className="group__title">Second adjustment</legend>
        <div className="switch-row">
          <label htmlFor="machine-secondary" className="switch-row__label">
            Inner burr or other second dial
            <span className="field__hint">For grinders like the Barista Express that have one</span>
          </label>
          <Switch.Root id="machine-secondary" className="switch" checked={hasSecondary} onCheckedChange={setHasSecondary} data-testid="machine-secondary-toggle">
            <Switch.Thumb className="switch__thumb" />
          </Switch.Root>
        </div>
        {hasSecondary && (
          <>
            <Field label="Name" value={secName} onChange={(e) => setSecName(e.target.value)} data-testid="machine-secondary-name" />
            <div className="grid-3">
              <Field label="Lowest" inputMode="decimal" value={secMin} onChange={(e) => setSecMin(e.target.value)} data-testid="machine-secondary-min" />
              <Field label="Highest" inputMode="decimal" value={secMax} onChange={(e) => setSecMax(e.target.value)} data-testid="machine-secondary-max" />
              <Field label="Set to" inputMode="decimal" value={secValue} onChange={(e) => setSecValue(e.target.value)} data-testid="machine-secondary-value" />
            </div>
            {errors.secondaryAdjustment && <p className="field__error">{errors.secondaryAdjustment}</p>}
          </>
        )}
      </fieldset>

      <fieldset className="group">
        <legend className="group__title">Shot defaults</legend>
        <div className="grid-2">
          <Field label="Dose" unit="g" inputMode="decimal" value={dose} onChange={(e) => setDose(e.target.value)} error={errors.defaultDose} data-testid="machine-dose" />
          <Field
            label="Ratio"
            unit="×"
            inputMode="decimal"
            value={ratio}
            onChange={(e) => setRatio(e.target.value)}
            error={errors.defaultRatio}
            hint={Number.isFinite(yieldG) ? `${yieldG} g out` : undefined}
            data-testid="machine-ratio"
          />
        </div>
        <div className="grid-2">
          <Field label="Target time from" unit="s" inputMode="decimal" value={tMin} onChange={(e) => setTMin(e.target.value)} error={errors.targetTimeMin} data-testid="machine-time-min" />
          <Field label="to" unit="s" inputMode="decimal" value={tMax} onChange={(e) => setTMax(e.target.value)} error={errors.targetTimeMax} data-testid="machine-time-max" />
        </div>
      </fieldset>

      {footer}

      <div className="action-bar">
        <button type="submit" className="button button--primary button--block" data-testid="machine-save">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

function friendly(key: string, message: string): string {
  if (message.includes('scaleMin must be less')) return 'Coarsest must be higher than finest';
  if (message.includes('targetTimeMin')) return 'Must be at least the "from" time';
  switch (key) {
    case 'name':
      return 'Give the machine a name';
    case 'scaleMin':
    case 'scaleMax':
      return 'Enter a number';
    case 'step':
      return 'Enter a step above 0';
    case 'defaultDose':
      return 'Between 1 and 40 g';
    case 'defaultRatio':
      return 'Between 1 and 10';
    case 'secondaryAdjustment':
      return 'Check the second adjustment values';
    default:
      return 'Check this value';
  }
}
