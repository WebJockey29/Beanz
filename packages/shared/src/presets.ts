import type { MachineCreate, MachineFields } from './entities';

/**
 * Built-in machine presets: canonical data shared by the web app (machine set-up
 * screen), the API and packages/model. `machine` uses exactly the Machine field
 * names, so a preset becomes a Machine with `machineFromPreset()` and no mapping.
 *
 * Presets are templates, not records: the user's Machine row is a copy, which
 * they can edit (e.g. after moving the inner burr). The model's learned values
 * live in `Machine.learnedParams`, never here.
 */
export interface MachinePreset {
  /** Stable slug; safe to store client-side (e.g. remember the last picked preset). */
  id: string;
  /** Display name for pickers. */
  label: string;
  /** Other brand names the same machine is sold under (Sage = UK/EU/AU, Breville = US/CA/AU). */
  brandAliases: readonly string[];
  /** Manufacturer model codes covered by this preset. */
  modelCodes: readonly string[];
  /** Every Machine field except `learnedParams` (always null for a new machine) and `presetId` (= `id`). */
  machine: Readonly<Omit<MachineFields, 'learnedParams' | 'presetId'>>;
  /** Short facts the UI can show next to the preset ("why these numbers"). */
  notes: readonly string[];
}

export const BARISTA_EXPRESS_PRESET: MachinePreset = Object.freeze({
  id: 'sage-barista-express',
  label: 'Sage / Breville Barista Express (BES870/BES875)',
  brandAliases: Object.freeze(['Sage', 'Breville']),
  modelCodes: Object.freeze(['BES870', 'BES875']),
  machine: Object.freeze({
    name: 'Barista Express',
    brand: 'Sage',
    model: 'BES875',
    // Outer "grind size" dial: 16 clicks, 1 = finest.
    scaleMin: 1,
    scaleMax: 16,
    step: 1,
    stepped: true,
    scaleLabels: null,
    // Inner (upper) burr: factory position 5 of 1-10; a coarse offset under the dial.
    secondaryAdjustment: Object.freeze({ name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 }),
    defaultDose: 18,
    defaultRatio: 2,
    targetTimeMin: 25,
    targetTimeMax: 30,
  }),
  notes: Object.freeze([
    'Outer grind dial 1-16 (1 = finest), stepped.',
    'Inner burr 1-10, factory setting 5; move it only when the dial runs out of range.',
    '18 g in, 36 g out (1:2) in 25-30 s.',
  ]),
}) as MachinePreset;

/** All presets, in picker order. */
export const MACHINE_PRESETS: readonly MachinePreset[] = Object.freeze([BARISTA_EXPRESS_PRESET]);

export function findMachinePreset(id: string): MachinePreset | undefined {
  return MACHINE_PRESETS.find((p) => p.id === id);
}

/**
 * A `MachineCreate` body (POST /api/machines) or sync push base built from a preset.
 * Pass a client id for offline creation; overrides win over preset values.
 */
export function machineFromPreset(
  preset: MachinePreset,
  overrides: Partial<MachineCreate> = {},
): MachineCreate & MachineFields {
  const { secondaryAdjustment, ...rest } = preset.machine;
  return {
    ...rest,
    // Fresh copies so callers can mutate the result without touching the preset.
    secondaryAdjustment: secondaryAdjustment ? { ...secondaryAdjustment } : null,
    scaleLabels: rest.scaleLabels ? [...rest.scaleLabels] : null,
    learnedParams: null,
    presetId: preset.id,
    ...overrides,
  } as MachineCreate & MachineFields;
}
