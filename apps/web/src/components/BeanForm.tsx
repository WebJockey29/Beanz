import { useState, type FormEvent, type ReactNode } from 'react';
import { BeanCreate, PROCESSES, ROAST_LEVELS, type BeanDraft, type FieldConfidence } from '@beanz/shared';
import { PROCESS_LABEL, ROAST_LABEL } from '../lib/format';
import { Field, SelectField } from './Field';

export const LOW_CONFIDENCE = 0.7;

type Props = {
  draft: BeanDraft;
  confidence?: FieldConfidence | null;
  source: 'scan' | 'manual';
  submitLabel: string;
  onSubmit: (bean: BeanCreate) => void | Promise<void>;
  secondary?: ReactNode;
};

type Draft = { [K in keyof BeanDraft]: string };

const toStrings = (d: BeanDraft): Draft => ({
  name: d.name ?? '',
  roaster: d.roaster ?? '',
  origin: d.origin ?? '',
  region: d.region ?? '',
  altitudeM: d.altitudeM == null ? '' : String(d.altitudeM),
  variety: d.variety ?? '',
  process: d.process ?? '',
  roastLevel: d.roastLevel ?? '',
  roastDate: d.roastDate ?? '',
  tastingNotes: d.tastingNotes.join(', '),
});

/** Editable bean profile. Low-confidence scan fields get a "Check" flag and amber edge until edited. */
export function BeanForm({ draft, confidence, source, submitLabel, onSubmit, secondary }: Props) {
  const [v, setV] = useState<Draft>(() => toStrings(draft));
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const set = (k: keyof Draft) => (e: { target: { value: string } }) => {
    setV((p) => ({ ...p, [k]: e.target.value }));
    setTouched((t) => new Set(t).add(k));
  };
  const low = (k: keyof Draft) => !touched.has(k) && confidence?.[k] != null && confidence[k]! < LOW_CONFIDENCE;
  const flag = (k: keyof Draft) =>
    low(k) ? (
      <span className="flag" data-testid={`bean-flag-${k}`}>
        Check this
      </span>
    ) : undefined;

  function submit(e: FormEvent) {
    e.preventDefault();
    const candidate = {
      name: v.name.trim(),
      roaster: v.roaster.trim() || null,
      origin: v.origin.trim() || null,
      region: v.region.trim() || null,
      altitudeM: v.altitudeM.trim() ? Math.round(Number(v.altitudeM)) : null,
      variety: v.variety.trim() || null,
      process: (v.process || null) as BeanCreate['process'],
      roastLevel: (v.roastLevel || null) as BeanCreate['roastLevel'],
      roastDate: v.roastDate || null,
      tastingNotes: v.tastingNotes
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      source,
      extractionConfidence: confidence ?? null,
    };
    const parsed = BeanCreate.safeParse(candidate);
    if (!parsed.success) {
      setError(candidate.name ? 'Some details are not valid. Check altitude (0–5000 m) and the roast date.' : 'Give the bean a name so you can find it later.');
      return;
    }
    setError(null);
    onSubmit(parsed.data);
  }

  return (
    <form className="bean-form" onSubmit={submit} noValidate data-testid="bean-form">
      <Field label="Name" value={v.name} onChange={set('name')} flag={flag('name')} error={error && !v.name.trim() ? error : null} autoComplete="off" data-testid="bean-name" />
      <Field label="Roaster" value={v.roaster} onChange={set('roaster')} flag={flag('roaster')} autoComplete="off" data-testid="bean-roaster" />
      <div className="grid-2">
        <Field label="Origin" value={v.origin} onChange={set('origin')} flag={flag('origin')} data-testid="bean-origin" />
        <Field label="Region" value={v.region} onChange={set('region')} flag={flag('region')} data-testid="bean-region" />
      </div>
      <div className="grid-2">
        <SelectField label="Roast level" value={v.roastLevel} onChange={set('roastLevel')} flag={flag('roastLevel')} data-testid="bean-roast-level">
          <option value="">Not sure</option>
          {ROAST_LEVELS.map((r) => (
            <option key={r} value={r}>
              {ROAST_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <SelectField label="Process" value={v.process} onChange={set('process')} flag={flag('process')} data-testid="bean-process">
          <option value="">Not sure</option>
          {PROCESSES.map((p) => (
            <option key={p} value={p}>
              {PROCESS_LABEL[p]}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="grid-2">
        <Field label="Roast date" type="date" value={v.roastDate} onChange={set('roastDate')} flag={flag('roastDate')} data-testid="bean-roast-date" />
        <Field label="Altitude" unit="m" inputMode="numeric" value={v.altitudeM} onChange={set('altitudeM')} flag={flag('altitudeM')} data-testid="bean-altitude" />
      </div>
      <Field label="Variety" value={v.variety} onChange={set('variety')} flag={flag('variety')} data-testid="bean-variety" />
      <Field label="Tasting notes" hint="Separate with commas" value={v.tastingNotes} onChange={set('tastingNotes')} flag={flag('tastingNotes')} data-testid="bean-notes" />
      {error && v.name.trim() && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      {secondary}
      <div className="action-bar">
        <button type="submit" className="button button--primary button--block" data-testid="bean-save">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
