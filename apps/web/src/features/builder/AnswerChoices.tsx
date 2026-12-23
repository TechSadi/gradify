import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CorrectRadioProps {
  /** One per question, so only one answer can be ticked. */
  name: string;
  checked: boolean;
  onSelect: () => void;
  /** Only when the radio has no visible label. */
  label?: string;
}

/** The 18 px dot that marks the correct answer. Put it in a `relative` label. */
export function CorrectRadio({ name, checked, onSelect, label }: CorrectRadioProps) {
  return (
    <>
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        aria-label={label}
        className="peer absolute size-px opacity-0"
      />
      <span
        aria-hidden="true"
        className="flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-outline text-primary-foreground peer-checked:border-success peer-checked:bg-success [&_svg]:hidden peer-checked:[&_svg]:block"
      >
        <Check className="size-[11px]" strokeWidth={3.5} />
      </span>
    </>
  );
}

interface AnswerChoicesProps {
  /** The question's id. */
  name: string;
  label: string;
  choices: readonly { key: string; text: string; isMissing?: boolean }[];
  correct: string | null;
  onSelect: (key: string) => void;
  /** Two columns of smaller options (the import review's draft cards). */
  compact?: boolean;
}

/** The options of a question, with the correct one ticked. Works without opening the editor. */
export function AnswerChoices({
  name,
  label,
  choices,
  correct,
  onSelect,
  compact = false,
}: AnswerChoicesProps) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'grid',
        compact
          ? 'grid-cols-1 gap-1.5 sm:grid-cols-2'
          : 'grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-2',
      )}
    >
      {choices.map(({ key, text, isMissing }) => (
        <label
          key={key}
          className={cn(
            'relative flex min-h-11 cursor-pointer items-center leading-snug transition-colors duration-150 has-checked:border-success-border has-checked:bg-success-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring motion-reduce:transition-none',
            compact
              ? 'gap-2 rounded-[9px] border px-2.5 py-2 text-[13px] has-checked:font-semibold'
              : 'gap-2.5 rounded-[10px] border bg-option-ground px-3.5 py-[11px] text-[15px]',
          )}
        >
          <CorrectRadio name={name} checked={key === correct} onSelect={() => onSelect(key)} />
          <span className={isMissing ? 'text-muted-foreground' : 'min-w-0 wrap-anywhere'}>
            {text}
          </span>
        </label>
      ))}
    </div>
  );
}
