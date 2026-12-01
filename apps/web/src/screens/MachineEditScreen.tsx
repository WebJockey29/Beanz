import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MachineForm, type MachineDraft } from '../components/MachineForm';
import { ScreenHeader } from '../components/ScreenHeader';
import { SelectField } from '../components/Field';
import { EmptyState } from '../components/States';
import { useToast } from '../lib/toast';
import { findMachine, MACHINE_PRESETS } from '../mock/data';

const CUSTOM: MachineDraft = { name: '', scaleMin: 1, scaleMax: 30 };

export function MachineEditScreen() {
  const { id } = useParams();
  const isNew = id === undefined;
  const machine = findMachine(id);
  const navigate = useNavigate();
  const toast = useToast();
  const [presetKey, setPresetKey] = useState('');
  const preset = MACHINE_PRESETS.find((p) => p.key === presetKey);

  if (!isNew && !machine) {
    return (
      <>
        <ScreenHeader title="Machine" back="/machines" />
        <EmptyState icon="machines" title="This machine was deleted" body="It may have been removed on another device." testid="machine-missing" />
      </>
    );
  }

  const initial: MachineDraft = machine ?? preset?.fields ?? CUSTOM;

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
              <option key={p.key} value={p.key}>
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
        onSubmit={(m) => {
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
              onConfirm={() => {
                toast.show({ message: `${machine!.name} deleted` });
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
