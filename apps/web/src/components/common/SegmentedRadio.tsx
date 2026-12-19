import { cn } from '@/lib/utils';

interface SegmentedRadioProps<T extends string> {
  /** Groups the radios, so it must be unique on the page. */
  name: string;
  /** `describedBy` is the id of the text that explains the option. */
  options: readonly { id: T; label: string; describedBy?: string }[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
  labelledBy?: string;
  /** Equal columns over the full width, slightly lower. */
  isFullWidth?: boolean;
}

/** A choice of a few options side by side. Real radios, so the arrow keys work. */
export function SegmentedRadio<T extends string>({
  name,
  options,
  value,
  onChange,
  label,
  labelledBy,
  isFullWidth = false,
}: SegmentedRadioProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cn(
        'gap-0.5 rounded-[11px] bg-surface p-[3px]',
        isFullWidth ? 'grid auto-cols-fr grid-flow-col' : 'flex w-fit max-w-full flex-wrap',
      )}
    >
      {options.map((option) => (
        <label
          key={option.id}
          className={cn(
            'relative flex min-h-11 cursor-pointer items-center justify-center rounded-segment px-3.5 text-center text-[13px] leading-tight font-semibold text-foreground-sub transition-colors duration-150 hover:text-foreground has-checked:bg-segment-active has-checked:text-foreground has-checked:shadow-segment has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed',
            isFullWidth ? 'md:min-h-8' : 'md:min-h-[34px]',
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.id}
            checked={value === option.id}
            onChange={() => onChange(option.id)}
            aria-describedby={option.describedBy}
            className="absolute size-px opacity-0"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
