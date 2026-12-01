// Machine grind-scale helpers: normalise any scale to u ∈ [0, 1] and snap back.
//
//   u = (setting − scaleMin) / (scaleMax − scaleMin)        0 = finest, 1 = coarsest
//
// Stepped scales snap to scaleMin + n·step. Stepless scales snap to half a marking
// (step / 2): the finest adjustment a user can reliably set by eye on a marked collar.

import type { MachineConfig } from './machine-adapter';

export const span = (m: Pick<MachineConfig, 'scaleMin' | 'scaleMax'>): number => m.scaleMax - m.scaleMin;

export const toU = (m: Pick<MachineConfig, 'scaleMin' | 'scaleMax'>, setting: number): number =>
  (setting - m.scaleMin) / span(m);

export const fromU = (m: Pick<MachineConfig, 'scaleMin' | 'scaleMax'>, u: number): number => m.scaleMin + u * span(m);

/** Smallest setting change the model will recommend, in machine units. */
export function resolution(m: Pick<MachineConfig, 'step' | 'stepped'>): number {
  return m.stepped ? m.step : m.step / 2;
}

/** Number of resolution steps across the whole scale. */
export const stepsPerScale = (m: Pick<MachineConfig, 'scaleMin' | 'scaleMax' | 'step' | 'stepped'>): number =>
  span(m) / resolution(m);

const tidy = (x: number): number => Number(x.toFixed(6));

type ScaleSpec = Pick<MachineConfig, 'scaleMin' | 'scaleMax' | 'step' | 'stepped'>;

function snapWith(m: ScaleSpec, setting: number, mode: 'round' | 'floor' | 'ceil'): number {
  const r = resolution(m);
  const maxN = Math.floor(span(m) / r + 1e-9);
  const x = (setting - m.scaleMin) / r;
  const n = mode === 'round' ? Math.round(x) : mode === 'floor' ? Math.floor(x + 1e-9) : Math.ceil(x - 1e-9);
  return tidy(m.scaleMin + Math.min(maxN, Math.max(0, n)) * r);
}

/** Nearest valid setting on the machine (clamped to the scale). Non-finite input → scaleMin. */
export function snapSetting(m: ScaleSpec, setting: number): number {
  return snapWith(m, Number.isFinite(setting) ? setting : m.scaleMin, 'round');
}

/** Largest valid setting ≤ x (clamped). */
export const snapDown = (m: ScaleSpec, x: number): number => snapWith(m, x, 'floor');
/** Smallest valid setting ≥ x (clamped). */
export const snapUp = (m: ScaleSpec, x: number): number => snapWith(m, x, 'ceil');

/** Display label: `scaleLabels[n]` for a labelled scale, else the number. */
export function settingLabel(m: ScaleSpec & { scaleLabels?: readonly string[] | null }, setting: number): string {
  const s = snapSetting(m, setting);
  if (m.scaleLabels?.length) {
    const n = Math.round((s - m.scaleMin) / resolution(m));
    const label = m.scaleLabels[n];
    if (label !== undefined) return label;
  }
  return String(s);
}
