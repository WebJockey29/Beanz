import { useId, useState, type FormEvent } from 'react';
import type { FeedbackTag, Machine, ShotFields } from '@beanz/shared';
import { formatSetting } from '../lib/format';
import { FeedbackChips } from './FeedbackChips';
import { Field } from './Field';
import { RatingInput } from './RatingInput';

type Props = {
  machine: Machine;
  bagId: string;
  recommended: number;
  expectedTime: number;
  /** The shot as entered, plus the prediction that was shown (predictedSetting/Time). */
  onSave: (shot: ShotFields) => void | Promise<void>;
};

const parse = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));

/**
 * Log a shot in under 10 s: grind and dose are prefilled, time and yield open the numeric
 * keypad, taste is tap chips, rating and note are optional. Save sits in a sticky bar.
 */
export function ShotLogForm({ machine, bagId, recommended, expectedTime, onSave }: Props) {
  const tagsLabel = useId();
  const ratingLabel = useId();
  const yieldHint = useId();
  const [grind, setGrind] = useState(recommended);
  const [dose, setDose] = useState(String(machine.defaultDose));
  const [time, setTime] = useState('');
  const [yieldG, setYieldG] = useState('');
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [rating, setRating] = useState<number | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const clamp = (v: number) => Math.min(machine.scaleMax, Math.max(machine.scaleMin, Number(v.toFixed(3))));
  const nudge = (dir: -1 | 1) => setGrind((g) => clamp(g + dir * machine.step));
  const targetYield = Math.round(machine.defaultDose * machine.defaultRatio);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const next: Record<string, string> = {};
    const d = parse(dose);
    const t = parse(time);
    const y = parse(yieldG);
    if (d == null || !(d > 0 && d <= 40)) next.dose = 'Enter a dose between 1 and 40 g';
    if (t != null && !(t > 0 && t <= 300)) next.time = 'Enter a time up to 300 s';
    if (y != null && !(y > 0 && y <= 200)) next.yield = 'Enter a yield up to 200 g';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      await onSave({
      bagId,
      machineId: machine.id,
      grindSetting: grind,
      doseG: d!,
      timeS: t,
      yieldG: y,
      feedbackTags: tags,
      rating,
      notes: note.trim() || null,
      predictedSetting: recommended,
      predictedTime: expectedTime,
      pulledAt: new Date().toISOString(),
      });
    } finally {
      setSaving(false);
    }
    setTime('');
    setYieldG('');
    setTags([]);
    setRating(null);
    setNote('');
    setNoteOpen(false);
  }

  return (
    <form className="shot-form" onSubmit={submit} noValidate aria-labelledby="log-title" data-testid="shot-form">
      <h2 id="log-title" className="section-title">
        Log this shot
      </h2>

      <div className="stepper" role="group" aria-labelledby="grind-label">
        <span id="grind-label" className="field__label">
          Grind
        </span>
        <div className="stepper__row">
          <button type="button" className="stepper__btn" aria-label="One step finer" data-testid="grind-finer" onClick={() => nudge(-1)} disabled={grind <= machine.scaleMin}>
            −
          </button>
          <input
            className="stepper__value"
            aria-labelledby="grind-label"
            inputMode="decimal"
            value={formatSetting(grind, machine.step)}
            onChange={(e) => {
              const v = parse(e.target.value);
              if (v != null && !Number.isNaN(v)) setGrind(clamp(v));
            }}
            data-testid="shot-grind"
          />
          <button type="button" className="stepper__btn" aria-label="One step coarser" data-testid="grind-coarser" onClick={() => nudge(1)} disabled={grind >= machine.scaleMax}>
            +
          </button>
        </div>
        <p className="field__hint">{grind === recommended ? 'Recommended setting' : `Recommended ${formatSetting(recommended, machine.step)}`}</p>
      </div>

      <div className="grid-3">
        <Field label="Dose" unit="g" inputMode="decimal" value={dose} onChange={(e) => setDose(e.target.value)} error={errors.dose} data-testid="shot-dose" />
        <Field
          label="Time"
          unit="s"
          inputMode="decimal"
          placeholder={`${machine.targetTimeMin}–${machine.targetTimeMax}`}
          value={time}
          onChange={(e) => setTime(e.target.value)}
          error={errors.time}
          data-testid="shot-time"
        />
        <Field
          label="Yield"
          unit="g"
          inputMode="decimal"
          placeholder={String(targetYield)}
          value={yieldG}
          onChange={(e) => setYieldG(e.target.value)}
          error={errors.yield}
          {...(errors.yield ? {} : { 'aria-describedby': yieldHint })}
          data-testid="shot-yield"
        />
      </div>
      {!errors.yield && (
        <p id={yieldHint} className="field__hint" data-testid="shot-yield-hint">
          Yield is optional, but weighing it makes the next suggestion more accurate.
        </p>
      )}

      <div className="form-block">
        <p id={tagsLabel} className="field__label">
          How did it taste? <span className="field__optional">Pick any</span>
        </p>
        <FeedbackChips value={tags} onChange={setTags} labelledBy={tagsLabel} />
      </div>

      <div className="form-block">
        <p id={ratingLabel} className="field__label">
          Rating
        </p>
        <RatingInput value={rating} onChange={setRating} labelledBy={ratingLabel} />
      </div>

      {noteOpen ? (
        <div className="field">
          <label htmlFor="shot-note" className="field__label">
            Note
          </label>
          <div className="field__control">
            <textarea id="shot-note" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="shot-note" autoFocus />
          </div>
        </div>
      ) : (
        <button type="button" className="link-button" data-testid="shot-add-note" onClick={() => setNoteOpen(true)}>
          Add a note
        </button>
      )}

      <div className="action-bar">
        <button type="submit" className="button button--primary button--block" data-testid="shot-save">
          Save shot
        </button>
      </div>
    </form>
  );
}
