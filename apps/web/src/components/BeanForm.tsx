import { useState, type FormEvent, type ReactNode } from 'react';
import { BeanCreate, PROCESSES, ROAST_LEVELS, type BeanDraft, type BeanSource, type FieldConfidence } from '@beanz/shared';
import { PROCESS_LABEL, ROAST_LABEL } from '../lib/format';
import { CHECK_THRESHOLD } from '@beanz/model';
import { Field, SelectField } from './Field';

/** Same rule as the server's `checkThis` (used only when no explicit flag list is passed). */
export const LOW_CONFIDENCE = CHECK_THRESHOLD;

/** Secondary fields, behind "More details" unless they already hold a value. */
const MORE: EditKey[] = ['region', 'altitudeM', 'variety', 'producer', 'tastingNotes'];

type Props = {
  draft: BeanDraft;
  confidence?: FieldConfidence | null;
  source: BeanSource;
  submitLabel: string;
  onSubmit: (bean: BeanCreate) => void | Promise<void>;
  secondary?: ReactNode;
  /** Fields to mark "Check this" (from the server's flags). Defaults to confidence < LOW_CONFIDENCE. */
  flagged?: readonly string[];
  /** What the scanner read on the label, per field; shown under flagged fields. */
  evidence?: Partial<Record<string, string>>;
};

/** The fields the form edits; the other scan extras are carried through to the saved bean. */
type EditKey = 'name' | 'roaster' | 'origin' | 'region' | 'altitudeM' | 'variety' | 'process' | 'roastLevel' | 'roastDate' | 'tastingNotes' | 'producer';
type Draft = Record<EditKey, string>;

/** Scan-only extras saved as read (not shown in the form). `isDecaf: null` (label silent) saves as false. */
function extrasFrom(d: BeanDraft, touched: Set<string>): Partial<BeanCreate> {
  const out: Partial<BeanCreate> = {};
  const keep = <K extends keyof BeanDraft & keyof BeanCreate>(k: K) => {
    if (d[k] !== undefined) (out as Record<string, unknown>)[k] = d[k];
  };
  keep('species');
  keep('robustaPct');
  keep('roastDegree');
  keep('roastDegreeScale');
  keep('bestBeforeDate');
  keep('isBlend');
  keep('intendedUse');
  keep('netWeightG');
  // An edited altitude / roast level no longer matches what the label said.
  if (!touched.has('altitudeM')) keep('altitudeRangeM');
  if (!touched.has('roastLevel')) keep('roastLevelBasis');
  if (d.isDecaf !== undefined) out.isDecaf = d.isDecaf ?? false;
  return out;
}

const toStrings = (d: BeanDraft): Draft => ({
  producer: d.producer ?? '',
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
export function BeanForm({ draft, confidence, source, submitLabel, onSubmit, secondary, flagged, evidence }: Props) {
  const [v, setV] = useState<Draft>(() => toStrings(draft));
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // Open when the draft already has secondary values (a scan read them): they need a look too.
  const [moreOpen, setMoreOpen] = useState(() => MORE.some((k) => (toStrings(draft)[k] ?? '').trim() !== ''));

  const set = (k: keyof Draft) => (e: { target: { value: string } }) => {
    setV((p) => ({ ...p, [k]: e.target.value }));
    setTouched((t) => new Set(t).add(k));
  };
  const isFlagged = (k: keyof Draft) => (flagged ? flagged.includes(k) : confidence?.[k] != null && confidence[k]! < LOW_CONFIDENCE);
  const low = (k: keyof Draft) => !touched.has(k) && isFlagged(k);
  /** `Read: "…"` under a flagged field, so the person can compare with what the scanner saw. */
  const read = (k: keyof Draft, hint?: string) => {
    const text = isFlagged(k) ? evidence?.[k] : undefined;
    if (!text) return hint;
    return (
      <>
        {hint && <span className="field__hint-line">{hint}</span>}
        <span className="evidence" data-testid={`bean-evidence-${k}`}>
          Read on the label: <q>{text}</q>
        </span>
      </>
    );
  };
  const flag = (k: keyof Draft) =>
    low(k) ? (
      <span className="flag" data-testid={`bean-flag-${k}`}>
        Check this
      </span>
    ) : undefined;

  const moreFlags = MORE.filter((k) => low(k)).length;

  function submit(e: FormEvent) {
    e.preventDefault();
    const candidate = {
      ...extrasFrom(draft, touched),
      producer: v.producer.trim() || (draft.producer === undefined ? undefined : null),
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
      if (candidate.name) setMoreOpen(true);
      setError(candidate.name ? 'Some details are not valid. Check altitude (0–5000 m) and the roast date.' : 'Give the bean a name so you can find it later.');
      return;
    }
    setError(null);
    onSubmit(parsed.data);
  }

  return (
    <form className="bean-form" onSubmit={submit} noValidate data-testid="bean-form">
      <Field label="Name" value={v.name} onChange={set('name')} flag={flag('name')} hint={read('name')} error={error && !v.name.trim() ? error : null} autoComplete="off" data-testid="bean-name" />
      <Field label="Roaster" value={v.roaster} onChange={set('roaster')} flag={flag('roaster')} hint={read('roaster')} autoComplete="off" data-testid="bean-roaster" />
      <div className="grid-2">
        <SelectField label="Roast level" value={v.roastLevel} onChange={set('roastLevel')} flag={flag('roastLevel')} hint={read('roastLevel')} data-testid="bean-roast-level">
          <option value="">Not sure</option>
          {ROAST_LEVELS.map((r) => (
            <option key={r} value={r}>
              {ROAST_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <Field label="Roast date" type="date" value={v.roastDate} onChange={set('roastDate')} flag={flag('roastDate')} hint={read('roastDate')} data-testid="bean-roast-date" />
      </div>
      <div className="grid-2">
        <Field label="Origin" value={v.origin} onChange={set('origin')} flag={flag('origin')} hint={read('origin')} data-testid="bean-origin" />
        <SelectField label="Process" value={v.process} onChange={set('process')} flag={flag('process')} hint={read('process')} data-testid="bean-process">
          <option value="">Not sure</option>
          {PROCESSES.map((p) => (
            <option key={p} value={p}>
              {PROCESS_LABEL[p]}
            </option>
          ))}
        </SelectField>
      </div>
      <details className="more" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)} data-testid="bean-more">
        <summary className="more__summary" data-testid="bean-more-toggle">
          More details
          <span className="more__hint">{moreFlags ? `${moreFlags} to check` : 'Region, altitude, variety, producer, notes'}</span>
        </summary>
        <div className="more__body">
          <div className="grid-2">
            <Field label="Region" value={v.region} onChange={set('region')} flag={flag('region')} hint={read('region')} data-testid="bean-region" />
            <Field label="Altitude" unit="m" inputMode="numeric" value={v.altitudeM} onChange={set('altitudeM')} flag={flag('altitudeM')} hint={read('altitudeM')} data-testid="bean-altitude" />
          </div>
          <div className="grid-2">
            <Field label="Variety" value={v.variety} onChange={set('variety')} flag={flag('variety')} hint={read('variety')} data-testid="bean-variety" />
            <Field label="Producer" value={v.producer} onChange={set('producer')} flag={flag('producer')} hint={read('producer')} data-testid="bean-producer" />
          </div>
          <Field label="Tasting notes" hint={read('tastingNotes', 'Separate with commas')} value={v.tastingNotes} onChange={set('tastingNotes')} flag={flag('tastingNotes')} data-testid="bean-notes" />
        </div>
      </details>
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
