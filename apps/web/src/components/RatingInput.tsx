import * as RadioGroup from '@radix-ui/react-radio-group';

const WORDS = ['', 'Undrinkable', 'Poor', 'Okay', 'Good', 'Excellent'];

type Props = { value: number | null; onChange: (v: number | null) => void; labelledBy: string };

/** 1–5 segmented rating (Radix RadioGroup). Tapping the selected value again clears it. */
export function RatingInput({ value, onChange, labelledBy }: Props) {
  return (
    <div className="rating">
      <RadioGroup.Root
        className="segmented segmented--rating"
        aria-labelledby={labelledBy}
        value={value ? String(value) : ''}
        onValueChange={(v) => onChange(Number(v))}
        orientation="horizontal"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <RadioGroup.Item
            key={n}
            value={String(n)}
            className="segmented__item"
            aria-label={`${n}, ${WORDS[n]}`}
            data-testid={`rating-${n}`}
            onClick={() => {
              if (value === n) onChange(null);
            }}
          >
            {n}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      <p className="rating__word" aria-hidden="true">
        {value ? WORDS[value] : 'Optional'}
      </p>
    </div>
  );
}
