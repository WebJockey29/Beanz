import { formatSetting } from '../lib/format';

type Props = {
  min: number;
  max: number;
  step: number;
  value?: number | null;
  range?: [number, number] | null;
  /** Shorter, label-free variant used as a live preview in the machine form. */
  compact?: boolean;
  label?: string;
};

/**
 * The machine's own grind scale drawn as a ruler: finest on the left, coarsest on the right.
 * The crema needle marks the recommended setting; the band shows the plausible range.
 * This is the signature element of the app; keep everything around it quiet.
 */
export function GrindScale({ min, max, step, value, range, compact, label }: Props) {
  const span = max - min || 1;
  const pos = (v: number) => `${((Math.min(max, Math.max(min, v)) - min) / span) * 100}%`;
  const count = Math.round(span / step);
  // At most ~40 ticks fit a phone; every n-th tick is drawn, majors at nice intervals.
  const every = Math.max(1, Math.ceil(count / 40));
  const majorEvery = pickMajor(span, step);
  const ticks: { v: number; major: boolean }[] = [];
  for (let i = 0; i <= count; i += every) {
    const v = min + i * step;
    ticks.push({ v, major: isMultiple(v - min, majorEvery) || i === 0 || i === count });
  }
  if (ticks.at(-1)!.v !== max) ticks.push({ v: max, major: true });
  // Number only the major ticks, and drop a label that would crowd the end label.
  const labelled = ticks.filter((t) => t.major).map((t) => t.v);
  if (labelled.length > 2 && (max - labelled[labelled.length - 2]!) / span < 0.09) labelled.splice(labelled.length - 2, 1);

  return (
    <div className={`grind-scale${compact ? ' grind-scale--compact' : ''}`} role="img" aria-label={label ?? describe(min, max, step, value, range)}>
      <div className="grind-scale__track">
        {range && (
          <span className="grind-scale__band" style={{ left: pos(range[0]), width: `calc(${pos(range[1])} - ${pos(range[0])})` }} />
        )}
        {ticks.map((t) => (
          <span key={t.v} className={`grind-scale__tick${t.major ? ' is-major' : ''}`} style={{ left: pos(t.v) }} />
        ))}
        {value != null && <span className="grind-scale__needle" style={{ left: pos(value) }} />}
      </div>
      <div className="grind-scale__labels" aria-hidden="true">
        {labelled.map((v) => (
          <span key={v} style={{ left: pos(v) }}>
            {formatSetting(v, step)}
          </span>
        ))}
      </div>
      {!compact && (
        <div className="grind-scale__ends" aria-hidden="true">
          <span>Finer</span>
          <span>Coarser</span>
        </div>
      )}
    </div>
  );
}

function isMultiple(x: number, of: number) {
  const r = x / of;
  return Math.abs(r - Math.round(r)) < 1e-6;
}

function pickMajor(span: number, step: number): number {
  for (const m of [1, 2, 5, 10, 20, 25, 50]) {
    if (m >= step && span / m <= 8) return m;
  }
  return span / 4;
}

function describe(min: number, max: number, step: number, value?: number | null, range?: [number, number] | null) {
  const s = (v: number) => formatSetting(v, step);
  let out = `Grind scale from ${s(min)} (finest) to ${s(max)} (coarsest)`;
  if (value != null) out += `, recommended ${s(value)}`;
  if (range) out += `, likely between ${s(range[0])} and ${s(range[1])}`;
  return out;
}
