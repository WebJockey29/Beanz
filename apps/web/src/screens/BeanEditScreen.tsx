import type { BeanDraft } from '@beanz/shared';
import { Link, useNavigate, useParams } from 'react-router';
import { BeanForm } from '../components/BeanForm';
import { RecordProblem } from '../components/RecordProblem';
import { ScreenHeader } from '../components/ScreenHeader';
import { EmptyState, Skeleton } from '../components/States';
import { outboxKey } from '../data/db';
import { useActions, useData, useRecordProblems } from '../data/store';
import { useToast } from '../lib/toast';

/** Edit a saved bean (`/beans/:id`): the same form as a new bean, prefilled, saved through the outbox. */
export function BeanEditScreen() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const actions = useActions();
  const data = useData();
  const problems = useRecordProblems();
  const bean = data.beans.find((b) => b.id === id);

  if (!data.ready) return <Skeleton lines={6} />;
  if (!bean)
    return (
      <>
        <ScreenHeader title="Bean not found" back="/beans" />
        <EmptyState icon="beans" title="This bean isn't on this phone" body="It may have been deleted on another device." testid="bean-edit-missing">
          <Link to="/beans" className="button button--primary">
            Back to beans
          </Link>
        </EmptyState>
      </>
    );

  const problem = problems.get(outboxKey('beans', bean.id));
  const bagCount = data.bags.filter((b) => b.beanId === bean.id).length;
  return (
    <>
      <ScreenHeader
        title="Edit bean"
        subtitle={bagCount > 1 ? `Changes apply to all ${bagCount} bags of it, and to the next recommendation.` : 'Changes apply to the next recommendation.'}
        back="/beans"
      />
      {problem && <RecordProblem problem={problem} />}
      <BeanForm
        key={bean.updatedAt}
        draft={bean as unknown as BeanDraft}
        confidence={bean.extractionConfidence}
        flagged={[]}
        source={bean.source}
        submitLabel="Save changes"
        onSubmit={async (fields) => {
          // Editing doesn't change where the bean came from or what the scan read.
          const { source: _s, extractionConfidence: _c, id: _id, ...changes } = fields;
          await actions.saveBean(bean.id, changes);
          toast.show({ message: `${fields.name} saved` });
          navigate('/beans');
        }}
      />
    </>
  );
}
