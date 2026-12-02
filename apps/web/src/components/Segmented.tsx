import * as RadioGroup from '@radix-ui/react-radio-group';

type Option<T extends string> = { value: T; label: string };

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  labelledBy,
  testid,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Option<T>[];
  labelledBy: string;
  testid: string;
}) {
  return (
    <RadioGroup.Root className="segmented" aria-labelledby={labelledBy} value={value} onValueChange={(v) => onChange(v as T)} orientation="horizontal">
      {options.map((o) => (
        <RadioGroup.Item key={o.value} value={o.value} className="segmented__item" data-testid={`${testid}-${o.value}`}>
          {o.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
