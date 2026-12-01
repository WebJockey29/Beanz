import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { FEEDBACK_TAGS, type FeedbackTag } from '@beanz/shared';
import { applyTagToggle, TAG_LABEL } from '../lib/format';

const ORDER: FeedbackTag[] = ['great', 'sour', 'bitter', 'harsh', 'watery', 'too_fast', 'too_slow', 'channeling'];

type Props = { value: FeedbackTag[]; onChange: (tags: FeedbackTag[]) => void; labelledBy: string };

/** Multi-select tap chips (Radix ToggleGroup: aria-pressed + roving arrow-key focus). */
export function FeedbackChips({ value, onChange, labelledBy }: Props) {
  return (
    <ToggleGroup.Root
      type="multiple"
      className="chips"
      role="group"
      aria-labelledby={labelledBy}
      value={value}
      onValueChange={(next) => onChange(applyTagToggle(next as FeedbackTag[], value))}
    >
      {ORDER.filter((t) => FEEDBACK_TAGS.includes(t)).map((tag) => (
        <ToggleGroup.Item key={tag} value={tag} className={`chip${tag === 'great' ? ' chip--good' : ''}`} data-testid={`chip-${tag}`}>
          <svg className="chip__check" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {TAG_LABEL[tag]}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
