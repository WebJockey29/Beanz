import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { MACHINE_PRESETS, machineFromPreset } from '@beanz/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MachineForm, type MachineDraft } from '../components/MachineForm';
import { ScreenHeader } from '../components/ScreenHeader';
import { SelectField } from '../components/Field';
import { EmptyState, Skeleton } from '../components/States';
import { useActions, useData } from '../data/store';
import { useToast } from '../lib/toast';

const CUSTOM: MachineDraft = { name: '', scaleMin: 1, scaleMax: 30 };

export function MachineEditScreen() {
  const { id } = useParams();
  const isNew = id === undefined;
  const data = useData();
  const actions = useActions();
  const machine = data.machines.find((m) => m.id === id);
  const navigate = useNavigate();
  const toast = useToast();
  const [presetKey, setPresetKey] = useState('');
  const preset = MACHINE_PRESETS.find((p) => p.id === presetKey);

  if (!isNew && !data.ready) {
    return (
      <>
        <ScreenHeader title="Machine" back="/machines" />
        <Skeleton lines={5} />
      </>
    );
  }

  if (!isNew && !machine) {
    return (
      <>
        <ScreenHeader title="Machine" back="/machines" />
        <EmptyState icon="machines" title="This machine was deleted" body="It may have been removed on another device." testid="machine-missing" />
      </>
    );
  }

  const initial: MachineDraft = machine ?? (preset ? machineFromPreset(preset) : CUSTOM);

  return (
    <>
      <ScreenHeader title={isNew ? 'Add machine' : machine!.name} back="/machines" />
      {isNew && (
        <div className="group group--flush">
          <SelectField
            label="Start from a common model"
            hint="Fills in the scale for you. Choose Other to enter your own."
            value={presetKey}
            onChange={(e) => setPresetKey(e.target.value)}
            data-testid="machine-preset"
          >
            <option value="">Other (enter my own scale)</option>
            {MACHINE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      <MachineForm
        key={presetKey || id || 'custom'}
        initial={initial}
        submitLabel={isNew ? 'Add machine' : 'Save changes'}
        onSubmit={async (m) => {
          const { id: _ignored, ...fields } = m;
          if (isNew) await actions.addMachine(fields);
          else await actions.saveMachine(machine!.id, fields);
          toast.show({ message: isNew ? `${m.name} added` : 'Changes saved' });
          navigate('/machines');
        }}
        footer={
          !isNew && (
            <div className="danger-zone">
              <ConfirmDialog
                testid="machine-delete-dialog"
                title={`Delete ${machine!.name}?`}
                body="Its shot history stays in History, but Beanz stops suggesting settings for it. You can't undo this."
                confirmLabel="Delete machine"
                onConfirm={async () => {
                  const name = machine!.name;
                  await actions.removeMachine(machine!.id);
                  toast.show({ message: `${name} deleted` });
                  navigate('/machines');
                }}
                trigger={
                  <button type="button" className="button button--danger-quiet button--block" data-testid="machine-delete">
                    Delete machine
                  </button>
                }
              />
            </div>
          )
        }
      />
    </>
  );
}
