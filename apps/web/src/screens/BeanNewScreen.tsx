import { useNavigate } from 'react-router';
import { BeanForm } from '../components/BeanForm';
import { ScreenHeader } from '../components/ScreenHeader';
import { useToast } from '../lib/toast';

const EMPTY = {
  name: null,
  roaster: null,
  origin: null,
  region: null,
  altitudeM: null,
  variety: null,
  process: null,
  roastLevel: null,
  roastDate: null,
  tastingNotes: [],
};

export function BeanNewScreen() {
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <>
      <ScreenHeader title="New beans" subtitle="Only the name is required. Roast level and roast date help the first guess most." back="/beans" />
      <BeanForm
        draft={EMPTY}
        source="manual"
        submitLabel="Save bean"
        onSubmit={(bean) => {
          toast.show({ message: `${bean.name} saved. Here's your starting grind.` });
          navigate('/');
        }}
      />
    </>
  );
}
