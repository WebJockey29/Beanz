import { formatDay } from '../lib/format';

export type TrendPoint = { at: string; error: number };

/**
 * Single-series line: absolute prediction error (s) per shot. One series → no legend; the
 * heading names it. Recessive baseline, 2px line, 8px markers, last point labelled directly.
 * A visually hidden table carries the same data for screen readers.
 */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const W = 320;
  const H = 120;
  const pad = { l: 8, r: 40, t: 16, b: 22 };
  const maxY = Math.max(2, Math.ceil(Math.max(...points.map((p) => p.error))));
  const x = (i: number) => pad.l + (i / Math.max(1, points.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / maxY) * (H - pad.t - pad.b);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.error).toFixed(1)}`).join(' ');
  const last = points.at(-1);

  return (
    <figure className="trend" data-testid="learning-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Prediction error per shot, in seconds; falling over time" preserveAspectRatio="xMidYMid meet">
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="trend__axis" />
        <line x1={pad.l} x2={W - pad.r} y1={y(maxY)} y2={y(maxY)} className="trend__grid" />
        <text x={W - pad.r + 6} y={y(maxY) + 4} className="trend__tick">
          ±{maxY} s
        </text>
        <text x={W - pad.r + 6} y={y(0) + 4} className="trend__tick">
          0 s
        </text>
        <path d={d} className="trend__line" />
        {points.map((p, i) => (
          <circle key={p.at} cx={x(i)} cy={y(p.error)} r={4} className={`trend__dot${i === points.length - 1 ? ' is-last' : ''}`}>
            <title>{`${formatDay(p.at)}: off by ${p.error.toFixed(1)} s`}</title>
          </circle>
        ))}
        {last && (
          <text x={x(points.length - 1)} y={y(last.error) - 10} textAnchor="middle" className="trend__label">
            ±{last.error.toFixed(1)} s
          </text>
        )}
        <text x={pad.l} y={H - 4} className="trend__tick">
          First shot
        </text>
        <text x={W - pad.r} y={H - 4} textAnchor="end" className="trend__tick">
          Latest
        </text>
      </svg>
      <table className="visually-hidden">
        <caption>Prediction error per shot</caption>
        <thead>
          <tr>
            <th>Shot</th>
            <th>Error (s)</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.at}>
              <td>{formatDay(p.at)}</td>
              <td>{p.error.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
