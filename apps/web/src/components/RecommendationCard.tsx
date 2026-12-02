import { useId, useState } from 'react';
import type { Machine, PredictionResult } from '@beanz/shared';
import { formatSetting, statusWords } from '../lib/format';
import { GrindScale } from './GrindScale';

/** predict()'s status and shotsUsed drive the badge (Prediction from @beanz/model carries both). */
type Props = { machine: Machine; prediction: PredictionResult & { status: string; shotsUsed: number } };

/** Brew hero: the grind number on the machine's own scale, range, why, and the recipe. */
export function RecommendationCard({ machine, prediction }: Props) {
  const [open, setOpen] = useState(false);
  const reasonsId = useId();
  const s = (v: number) => formatSetting(v, machine.step);
  const yieldG = Math.round(machine.defaultDose * machine.defaultRatio);
  const [lo, hi] = prediction.range;
  const [why, ...more] = prediction.reasons;
  const badge = statusWords(prediction);

  return (
    <section className="rec" aria-labelledby="rec-title" data-testid="recommendation">
      <h2 id="rec-title" className="visually-hidden">
        Recommended grind
      </h2>
      <div className="rec__head" aria-live="polite" aria-atomic="true">
        <div>
          <p className="rec__lead">
            Grind <span className="visually-hidden">setting {s(prediction.setting)}</span>
          </p>
          <p className="rec__numeral" aria-hidden="true" data-testid="rec-setting">
            {s(prediction.setting)}
          </p>
        </div>
        <p className="rec__meta">
          <span className="rec__confidence" data-testid="rec-confidence" data-level={badge} data-status={prediction.status}>
            {badge}
          </span>
          <span>
            likely {s(lo)}–{s(hi)} on your {machine.name}
          </span>
          <span data-testid="rec-expected-time">
            about {Math.round(prediction.expectedTime)} s expected · {Math.round(prediction.confidence * 100)}% confident
          </span>
        </p>
      </div>

      <GrindScale min={machine.scaleMin} max={machine.scaleMax} step={machine.step} value={prediction.setting} range={prediction.range} />

      {machine.secondaryAdjustment && (
        <p className="rec__secondary">
          {machine.secondaryAdjustment.name} stays at <strong>{formatSetting(machine.secondaryAdjustment.value, machine.secondaryAdjustment.step)}</strong>
        </p>
      )}

      <dl className="recipe" aria-label="Target recipe">
        <div>
          <dt>Dose</dt>
          <dd data-testid="rec-dose">{machine.defaultDose} g</dd>
        </div>
        <div>
          <dt>Yield</dt>
          <dd>{yieldG} g</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>
            {machine.targetTimeMin}–{machine.targetTimeMax} s
          </dd>
        </div>
      </dl>

      {why && (
        <div className="rec__why">
          <p>{why}</p>
          {more.length > 0 && (
            <>
              <button
                type="button"
                className="link-button"
                aria-expanded={open}
                aria-controls={reasonsId}
                data-testid="rec-why-toggle"
                onClick={() => setOpen((o) => !o)}
              >
                {open ? 'Hide reasons' : `${more.length} more reason${more.length === 1 ? '' : 's'}`}
              </button>
              <ul id={reasonsId} hidden={!open}>
                {more.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
